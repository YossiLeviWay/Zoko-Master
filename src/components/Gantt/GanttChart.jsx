import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../firebase';
import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  setDoc
} from 'firebase/firestore';
import Header from '../Layout/Header';
import CategoryManager from './CategoryManager';
import CalendarDialog from './CalendarDialog';
import EventBank from './EventBank';
import { calendarDateFields, SCHOOL_WEEK, sortCalendarCategories, DEFAULT_EVENT_TEMPLATES, EVENT_COLORS, eventColor, todayScrollTop, nextVisibleDate } from '../../utils/calendarInteractions';
import EventModal from './EventModal';
import YearlyOverview from './YearlyOverview';
import PagePermissionsPanel from '../Shared/PagePermissionsPanel';
import DriveSyncStatus from '../Shared/DriveSyncStatus';
import { useContextMenu } from '../Common/ContextMenu';
import { usePermissions } from '../../hooks/usePermissions';
import { CalendarDays, ChevronDown, Plus, Search, Settings } from 'lucide-react';
import { academicYearDisplay, academicYearForDate } from '../../utils/academicYears';
import { schoolCollection } from '../../services/firestore/paths';
import { driveSyncChanged } from '../../utils/driveSyncPing.js';
import { subscribeInitiativeTimeline } from '../../services/firestore/initiativeRepository';
import { milestoneDate } from '../../utils/initiatives';
import { hasSessionValue, readSessionValue, useSessionState } from '../../utils/sessionCache';
import './Gantt.css';

const HEBREW_DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const ALL_DAY_INDICES = [0, 1, 2, 3, 4, 5, 6]; // Sun=0 ... Sat=6
const HEBREW_MONTHS = [
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'
];

const DEFAULT_CATEGORIES = ['כללי'];

const EVENT_SWATCHES = ['', ...EVENT_COLORS];

function getWeeksInMonth(year, month) {
  const weeks = [];
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);

  let current = new Date(firstDay);
  const dayOfWeek = current.getDay();
  current.setDate(current.getDate() - dayOfWeek);

  while (current <= lastDay || weeks.length === 0) {
    const week = [];
    for (let i = 0; i < 7; i++) {
      week.push(new Date(current));
      current.setDate(current.getDate() + 1);
    }
    weeks.push(week);
    if (current > lastDay && week[6] >= lastDay) break;
  }
  return weeks;
}

function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export default function GanttChart() {
  const { selectedSchool, userData, isGlobalAdmin, isPrincipal } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const requestedDate = params.get('date');
  const validRequestedDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate || '') && !Number.isNaN(Date.parse(requestedDate)) && new Date(requestedDate).toISOString().slice(0,10) === requestedDate ? requestedDate : '';
  useEffect(() => { if (validRequestedDate) { setYear(Number(validRequestedDate.slice(0,4))); setMonth(Number(validRequestedDate.slice(5,7))-1); } }, [validRequestedDate]);
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [month, setMonth] = useState(() => new Date().getMonth());
  const schoolId = selectedSchool || userData?.schoolId;
  // Everything the grid needs is remembered for the open tab, so coming back to this page starts
  // from the final picture (right days, categories, events, position) in its first frame.
  const cacheKey = `calendar:${schoolId || ''}`;
  const seenBefore = hasSessionValue(`${cacheKey}:days`) && hasSessionValue(`${cacheKey}:categories`);
  const monthEventsCached = Array.isArray(readSessionValue(`${cacheKey}:events`, {})[`${new Date().getFullYear()}-${new Date().getMonth()}`]);
  const [bankOpen, setBankOpen] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(params.get('categories') === '1');
  const [templates, setTemplates] = useSessionState(`${cacheKey}:templates`, DEFAULT_EVENT_TEMPLATES);
  const [templateDraft, setTemplateDraft] = useState(null);
  const [actionError, setActionError] = useState('');
  const [saving, setSaving] = useState(false);
  const [categoriesReady, setCategoriesReady] = useState(seenBefore);
  const [settingsReady, setSettingsReady] = useState(seenBefore);
  const [eventsReady, setEventsReady] = useState(monthEventsCached);
  // The grid is shown once, complete: after categories, visible days and events arrived and the
  // view is already positioned on today. Until then its space is reserved, so nothing jumps.
  const [revealed, setRevealed] = useState(false);
  const tableRef = useRef(null);
  const touchDrag = useRef(null);
  const [eventsByMonth, setEventsByMonth] = useSessionState(`${cacheKey}:events`, {});
  const events = eventsByMonth[`${year}-${month}`] || [];
  const [categories, setCategories] = useSessionState(`${cacheKey}:categories`, DEFAULT_CATEGORIES);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState(null);
  const [selectedDate, setSelectedDate] = useState(() => new Date());
  const [selectedCategory, setSelectedCategory] = useState('');
  const [yearlyOpen, setYearlyOpen] = useState(false);
  const [tooltip, setTooltip] = useState(null);
  const [columnWidths, setColumnWidths] = useState([1, 1, 1, 1, 1, 1, 1]);
  const [rowHeights, setRowHeights] = useState({});
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [phoneGrid, setPhoneGrid] = useState(false);
  const viewMenuRef = useRef(null);
  useEffect(() => {
    if (!filtersOpen) return undefined;
    const close = event => {
      if (event.type === 'keydown' ? event.key === 'Escape' : !viewMenuRef.current?.contains(event.target)) setFiltersOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [filtersOpen]);
  const [myClassOnly, setMyClassOnly] = useState(false);
  const [myGrades, setMyGrades] = useState([]);
  const [visibleDays, setVisibleDays] = useSessionState(`${cacheKey}:days`, [...SCHOOL_WEEK]);
  const [showDaySettings, setShowDaySettings] = useState(false);
  const [allHolidays, setAllHolidays] = useSessionState(`${cacheKey}:holidays`, []);
  const [userTeamIds, setUserTeamIds] = useSessionState(`${cacheKey}:teams`, []);
  const [calendarTasks, setCalendarTasks] = useSessionState(`${cacheKey}:tasks`, []);
  const [initiativeMilestones, setInitiativeMilestones] = useSessionState(`${cacheKey}:milestones`, []);
  const [activeAcademicYear, setActiveAcademicYear] = useSessionState(`${cacheKey}:year`, null);
  const [pendingTodayNavigation, setPendingTodayNavigation] = useState(!validRequestedDate);
  const [todayPulse, setTodayPulse] = useState(false);
  const todayCellRef = useRef(null);

  const { permissions } = usePermissions();
  const { menuProps } = useContextMenu();
  const canEditCalendar = permissions.calendar_edit;
  const hasAccessProfile = Boolean(userData?.accessProfilesBySchool?.[schoolId]);
  const canCreateCalendar = hasAccessProfile ? permissions['calendar.create'] : canEditCalendar;
  const canDeleteCalendar = hasAccessProfile ? permissions['calendar.manageSchoolCalendar'] : canEditCalendar;
  const canViewAllInitiatives = permissions['initiatives.viewAll'] || isGlobalAdmin() || isPrincipal();
  const [showPermissionsPanel, setShowPermissionsPanel] = useState(false);

  // Load user's team memberships for visibility filtering
  useEffect(() => {
    if (!schoolId || !userData?.uid) return;
    const unsub = onSnapshot(collection(db, `teams_${schoolId}`), (snap) => {
      const memberTeams = [];
      snap.docs.forEach(d => {
        const data = d.data();
        if (Array.isArray(data.memberIds) && data.memberIds.includes(userData.uid)) {
          memberTeams.push(d.id);
        }
      });
      setUserTeamIds(memberTeams);
    }, () => setUserTeamIds([]));
    return unsub;
  }, [schoolId, userData?.uid, setUserTeamIds]);

  // Load tasks with due dates for calendar display
  useEffect(() => {
    if (!schoolId) return;
    const sets = new Map();
    const emit = () => setCalendarTasks([...sets.values()].flat().filter(task => task.dueDate && task.status !== 'done' && task.status !== 'completed'));
    const unsubscribers = [collection(db, `tasks_${schoolId}`), schoolCollection(db, schoolId, 'tasks', 'nested')].map((ref, index) => onSnapshot(ref, snapshot => {
      sets.set(index, snapshot.docs.map(item => ({ id: item.id, ...item.data() })));
      emit();
    }, () => { sets.set(index, []); emit(); }));
    return () => unsubscribers.forEach(unsubscribe => unsubscribe());
  }, [schoolId, setCalendarTasks]);

  useEffect(() => subscribeInitiativeTimeline({
    db,
    schoolId,
    uid: userData?.uid,
    teamIds: userTeamIds,
    canViewAll: canViewAllInitiatives,
    onData: items => setInitiativeMilestones(items.filter(item => !['completed', 'cancelled'].includes(item.status))),
    onError: () => setInitiativeMilestones([]),
  }), [canViewAllInitiatives, schoolId, userData?.uid, userTeamIds, setInitiativeMilestones]);

  useEffect(() => {
    if (!schoolId) return;
    let unsubscribeYear = () => undefined;
    const unsubscribeSchool = onSnapshot(doc(db, 'schools', schoolId), schoolSnapshot => {
      const activeId = schoolSnapshot.data()?.activeAcademicYearId;
      unsubscribeYear();
      if (!activeId) {
        setActiveAcademicYear(null);
        return;
      }
      unsubscribeYear = onSnapshot(doc(db, `schools/${schoolId}/academicYears`, activeId), yearSnapshot => {
        setActiveAcademicYear(yearSnapshot.exists() ? { id: yearSnapshot.id, ...yearSnapshot.data() } : null);
      }, () => setActiveAcademicYear(null));
    });
    return () => { unsubscribeSchool(); unsubscribeYear(); };
  }, [schoolId, setActiveAcademicYear]);

  function handleToday() {
    // On a day the calendar does not show (Friday/Saturday) "today" means the next school day.
    const today = nextVisibleDate(new Date(), visibleDays);
    setYear(today.getFullYear());
    setMonth(today.getMonth());
    setSelectedDate(today);
    setPendingTodayNavigation(true);
  }

  const calendarReady = categoriesReady && settingsReady && eventsReady;
  // Runs before the browser paints: on a first positioning the grid appears already standing on
  // today, with no visible scrolling. Only the "today" button, pressed later, scrolls smoothly.
  useLayoutEffect(() => {
    if (!calendarReady) return;
    const wrap = tableRef.current;
    const cell = todayCellRef.current;
    if (!pendingTodayNavigation) { setRevealed(true); return; }
    if (!cell || !wrap) {
      // The day to stand on is in another month (for example Saturday the 31st -> Sunday the 1st): show that month.
      const focus = nextVisibleDate(new Date(), visibleDays);
      if (wrap && (focus.getMonth() !== month || focus.getFullYear() !== year)) { setYear(focus.getFullYear()); setMonth(focus.getMonth()); }
      else if (wrap) { setPendingTodayNavigation(false); setRevealed(true); }
      return;
    }
    const head = wrap.querySelector('thead')?.getBoundingClientRect().height || 0;
    const cellBox = cell.getBoundingClientRect();
    const wrapBox = wrap.getBoundingClientRect();
    // Assign scrollTop directly. scrollTo({ behavior }) was animating, and overflow:hidden
    // on the loading pane dropped the position when the pane was revealed.
    wrap.scrollTop = todayScrollTop({
      scrollTop: wrap.scrollTop, cellTop: cellBox.top, wrapTop: wrapBox.top,
      headHeight: head, wrapHeight: wrap.clientHeight, cellHeight: cellBox.height,
    });
    if (revealed) { cell.focus({ preventScroll: true }); setTodayPulse(true); }
    setPendingTodayNavigation(false);
    setRevealed(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, pendingTodayNavigation, visibleDays, year, calendarReady, categories]);

  useEffect(() => {
    if (!todayPulse) return;
    const timeout = window.setTimeout(() => setTodayPulse(false), 1400);
    return () => window.clearTimeout(timeout);
  }, [todayPulse]);

  // Check if a task is visible to the current user
  function isTaskVisible(task) {
    if (isGlobalAdmin() || isPrincipal()) return true;
    if (task.assigneeType === 'all_school') return true;
    if (task.assigneeType === 'team') return userTeamIds.includes(task.assigneeTeamId);
    if (task.assigneeType === 'individual') return (task.assigneeIds || []).includes(userData?.uid);
    if (task.assigneeType === 'participants') return (task.participantIds || []).includes(userData?.uid);
    return true;
  }

  function getTasksForDate(date) {
    const key = dateKey(date);
    return calendarTasks.filter(t => t.dueDate === key && isTaskVisible(t));
  }

  function getMilestonesForDate(date) {
    const key = dateKey(date);
    return initiativeMilestones.filter(item => {
      if (item.dateType === 'range') return item.startDate <= key && key <= item.endDate;
      return milestoneDate(item) === key;
    });
  }

  // Load visible days setting from Firestore
  useEffect(() => {
    if (!schoolId) return;
    // A listener (not a one-time read) answers from the in-memory cache at once on a repeat visit.
    return onSnapshot(doc(db, `settings_${schoolId}`, 'calendar'), docSnap => {
      if (docSnap.exists() && Array.isArray(docSnap.data().eventTemplates)) setTemplates(docSnap.data().eventTemplates);
      if (docSnap.exists() && Array.isArray(docSnap.data().visibleDays) && docSnap.data().visibleDays.length) {
        const savedDays = docSnap.data().visibleDays.filter(day => Number.isInteger(day) && day >= 0 && day <= 6);
        setVisibleDays(previous => (previous.length === savedDays.length && previous.every((day, index) => day === savedDays[index]) ? previous : savedDays));
      }
      setSettingsReady(true);
    }, () => setSettingsReady(true));
  }, [schoolId, setTemplates, setVisibleDays]);

  useEffect(() => {
    if (!schoolId) return;
    const q = query(collection(db, `holidays_${schoolId}`));
    const unsub = onSnapshot(q, (snap) => {
      setAllHolidays(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, () => setAllHolidays([]));
    return unsub;
  }, [schoolId, setAllHolidays]);

  async function saveDaySettings(days) {
    setVisibleDays(days);
    if (!schoolId) return;
    try {
      await setDoc(doc(db, `settings_${schoolId}`, 'calendar'), { visibleDays: days }, { merge: true });
    } catch (err) {
      console.error('Error saving day settings:');
    }
  }

  function toggleDay(dayIndex) {
    const newDays = visibleDays.includes(dayIndex)
      ? visibleDays.filter(d => d !== dayIndex)
      : [...visibleDays, dayIndex].sort((a, b) => a - b);
    if (newDays.length === 0) return; // must have at least 1 day
    saveDaySettings(newDays);
  }
  const holidays = allHolidays.filter(h => {
    const monthStart = new Date(year, month, 1);
    const monthEnd = new Date(year, month + 1, 0);
    const start = new Date(h.startDate + 'T00:00:00');
    const end = new Date((h.endDate || h.startDate) + 'T00:00:00');
    return start <= monthEnd && end >= monthStart;
  });

  // Build a map of holidays by date key
  const holidaysByDate = {};
  holidays.forEach(h => {
    const start = new Date(h.startDate);
    const end = new Date(h.endDate);
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const key = dateKey(d);
      if (!holidaysByDate[key]) holidaysByDate[key] = [];
      holidaysByDate[key].push(h);
    }
  });

  useEffect(() => {
    if (!schoolId) return;
    const colRef = collection(db, `events_${schoolId}`);
    const q = query(
      colRef,
      where('year', '==', year),
      where('month', '==', month)
    );
    const unsub = onSnapshot(q, (snap) => {
      const loaded = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(item => item.status !== 'archived');
      // Only a handful of months are kept, the one on screen always among them.
      setEventsByMonth(previous => Object.fromEntries([...Object.entries(previous).filter(([key]) => key !== `${year}-${month}`).slice(-5), [`${year}-${month}`, loaded]]));
      setEventsReady(true);
    }, () => setEventsReady(true));
    return unsub;
  }, [schoolId, year, month, setEventsByMonth]);

  useEffect(() => {
    if (!schoolId) return;
    const unsub = onSnapshot(collection(db, `categories_${schoolId}`), (snap) => {
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (docs.length > 0) {
        setCategories(sortCalendarCategories(docs).map(d => d.name));
      } else {
        setCategories(DEFAULT_CATEGORIES);
      }
      setCategoriesReady(true);
    }, () => { setCategoriesReady(true); setActionError('לא ניתן לטעון קטגוריות. נסו לרענן.'); });
    return unsub;
  }, [schoolId, setCategories]);

  // Filter events based on team visibility
  const canSeeAllEvents = isGlobalAdmin() || isPrincipal();
  useEffect(() => {
    if (!schoolId || !userData?.uid) return undefined;
    return onSnapshot(collection(db, `classes_${schoolId}`), snap => {
      setMyGrades(snap.docs.map(item => item.data()).filter(item => item.teacherId === userData.uid && item.status !== 'archived').map(item => item.gradeLevel).filter(Boolean));
    }, () => setMyGrades([]));
  }, [schoolId, userData?.uid]);

  function isEventVisible(event) {
    if (myClassOnly && myGrades.length && event.audience?.grade && !myGrades.includes(event.audience.grade)) return false;
    if (canSeeAllEvents) return true;
    if (!event.visibleTo || event.visibleTo === 'all') return true;
    if (Array.isArray(event.visibleTo)) {
      return event.visibleTo.some(teamId => userTeamIds.includes(teamId));
    }
    return true;
  }

  function getEventsForCell(date, category) {
    const key = dateKey(date);
    const cellEvents = events
      .filter(e => String(e.date || '').slice(0, 10) === key && (e.category || 'כללי') === category)
      .filter(isEventVisible);
    if (!searchQuery.trim()) return cellEvents;
    const q = searchQuery.toLowerCase();
    return cellEvents.map(e => ({
      ...e,
      _searchMatch: (e.title || '').toLowerCase().includes(q) ||
                     (e.description || '').toLowerCase().includes(q)
    }));
  }

  // Filter categories based on filter
  // An event whose category was renamed or removed still gets a row, so nothing disappears from the calendar.
  const shownCategories = [...new Set([...categories, ...events.map(event => event.category || 'כללי')])];
  const displayCategories = filterCategory === 'all'
    ? shownCategories
    : shownCategories.filter(c => c === filterCategory);

  function getHolidaysForCell(date) {
    return holidaysByDate[dateKey(date)] || [];
  }

  function handleCellClick(date, category) {
    if (!canCreateCalendar) return;
    setSelectedDate(date);
    setSelectedCategory(category);
    setEditingEvent(null);
    setTemplateDraft(null);
    setModalOpen(true);
  }

  function handleEventClick(e, event) {
    e.stopPropagation();
    if (!canEditCalendar) return;
    setTemplateDraft(null);
    setEditingEvent(event);
    setSelectedDate(null);
    setSelectedCategory(event.category);
    setModalOpen(true);
  }

  async function handleSaveEvent(eventData) {
    if (!(editingEvent ? canEditCalendar : canCreateCalendar) || !schoolId) return;
    if(saving)return;
    setSaving(true);setActionError('');
    try {
      const dated={...eventData,...calendarDateFields(eventData.date)};
      const colRef = collection(db, `events_${schoolId}`);
      if (editingEvent) {
        await updateDoc(doc(db, `events_${schoolId}`, editingEvent.id), dated);
      } else {
        await addDoc(colRef, {
          ...dated,
          schoolId,
          createdBy: userData?.uid || '',
          createdAt: new Date().toISOString()
        });
      }
      driveSyncChanged(schoolId);
      setModalOpen(false);
    } catch (err) {
      setActionError('האירוע לא נשמר. הטיוטה פתוחה ואפשר לנסות שוב.');
    } finally {setSaving(false);}
  }

  async function handleDeleteEvent() {
    if (!canDeleteCalendar || !editingEvent || !schoolId) return;
    try {
      await deleteDoc(doc(db, `events_${schoolId}`, editingEvent.id));
      driveSyncChanged(schoolId);
      setModalOpen(false);
    } catch (err) {
      alert('שגיאה במחיקת האירוע: ');
    }
  }

  async function saveTemplates(next) {
    if(!canEditCalendar || saving)return false;
    setSaving(true);setActionError('');
    try {await setDoc(doc(db, `settings_${schoolId}`, 'calendar'),{eventTemplates:next},{merge:true});setTemplates(next);return true;}
    catch {setActionError('התבניות לא נשמרו. נסו שוב.');return false;} finally {setSaving(false);}
  }
  function openTemplate(template, date=new Date(), category=categories[0]) {
    if(!canCreateCalendar)return;
    setEditingEvent(null);setTemplateDraft({title:template.title,description:template.description || '',color:template.color,date:dateKey(date),category});setSelectedDate(date);setSelectedCategory(category);setBankOpen(false);setModalOpen(true);
  }
  async function dropCalendar(event,date,category) {
    event.preventDefault();event.currentTarget.classList.remove('calendar-drop');
    if(saving)return;
    let payload;try{payload=JSON.parse(event.dataTransfer.getData('application/x-zoko-calendar'));}catch{return;}
    if(payload.templateId){const template=templates.find(item=>item.id===payload.templateId);if(template)openTemplate(template,date,category);return;}
    const item=events.find(item=>item.id===payload.eventId);
    if(!item || !canEditCalendar || !isEventVisible(item))return;
    setSaving(true);setActionError('');
    try {await updateDoc(doc(db,`events_${schoolId}`,item.id),{...calendarDateFields(dateKey(date)),category});driveSyncChanged(schoolId);}
    catch{setActionError('האירוע לא הועבר. הוא נשאר בתאריך המקורי.');}finally{setSaving(false);}
  }
  function touchHandle(payload) {
    return {
      onPointerDown:event=>{if(event.pointerType!=='touch'||saving)return;event.stopPropagation();event.currentTarget.setPointerCapture(event.pointerId);touchDrag.current={payload,target:null};},
      onPointerMove:event=>{const drag=touchDrag.current;if(!drag)return;const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-calendar-date]');if(drag.target!==target){drag.target?.classList.remove('calendar-drop');target?.classList.add('calendar-drop');drag.target=target;}const wrap=tableRef.current;const bounds=wrap.getBoundingClientRect();wrap.scrollBy({top:event.clientY<bounds.top+35?-22:event.clientY>bounds.bottom-35?22:0,left:event.clientX<bounds.left+35?-22:event.clientX>bounds.right-35?22:0});},
      onPointerUp:event=>{event.stopPropagation();const drag=touchDrag.current;touchDrag.current=null;if(!drag?.target)return;const target=drag.target;target.classList.remove('calendar-drop');dropCalendar({preventDefault(){},currentTarget:target,dataTransfer:{getData:()=>JSON.stringify(drag.payload)}},new Date(target.dataset.calendarDate+'T12:00:00'),target.dataset.calendarCategory);},
      onPointerCancel:()=>{touchDrag.current?.target?.classList.remove('calendar-drop');touchDrag.current=null;},
      onClick:event=>event.stopPropagation(),
    };
  }
  function calendarActions(date, category, item) {
    return [
      item && canEditCalendar && { label: 'עריכת האירוע', onClick: event => handleEventClick(event, item) },
      item && canCreateCalendar && { label: 'שכפול האירוע', onClick: () => openTemplate(item, date, category) },
      canCreateCalendar && { label: 'אירוע חדש ביום הזה', onClick: () => handleCellClick(date, category) },
    ].filter(Boolean);
  }
  function bindCalendarMenu(date, category, item, onEnter) {
    const props = menuProps(() => calendarActions(date, category, item));
    return {
      ...props,
      onContextMenu: event => { setTooltip(null); props.onContextMenu(event); },
      onKeyDown: event => { if (event.key === 'Enter' && onEnter) { event.stopPropagation(); onEnter(event); } props.onKeyDown(event); },
    };
  }

  function handleMouseEnter(e, event) {
    const rect = e.currentTarget.getBoundingClientRect();
    setTooltip({
      x: rect.left + rect.width / 2,
      y: rect.top - 8,
      event
    });
  }

  function handleMouseLeave() {
    setTooltip(null);
  }

  const handleColumnResize = useCallback((index, e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = columnWidths[index];

    function onMouseMove(ev) {
      const diff = (ev.clientX - startX) / 100;
      setColumnWidths(prev => {
        const next = [...prev];
        next[index] = Math.max(0.4, startWidth + diff);
        return next;
      });
    }

    function onMouseUp() {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    }

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [columnWidths]);

  const handleRowResize = useCallback((rowKey, e) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = rowHeights[rowKey] || 30;

    function onMouseMove(ev) {
      const diff = ev.clientY - startY;
      setRowHeights(prev => ({
        ...prev,
        [rowKey]: Math.max(24, startHeight + diff)
      }));
    }

    function onMouseUp() {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    }

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [rowHeights]);

  const weeks = getWeeksInMonth(year, month);
  const visibleColumnWidths = visibleDays.map(di => columnWidths[di] || 1);
  const totalFlex = visibleColumnWidths.reduce((a, b) => a + b, 0);

  // Count search matches for feedback (respecting visibility)
  const searchMatchCount = searchQuery.trim()
    ? events.filter(e => {
        if (!isEventVisible(e)) return false;
        const q = searchQuery.toLowerCase();
        return (e.title || '').toLowerCase().includes(q) ||
               (e.description || '').toLowerCase().includes(q);
      }).length
    : 0;

  const years = [];
  for (let y = year - 3; y <= year + 3; y++) years.push(y);

  const todayStamp = new Date();
  const focusDayKey = dateKey(nextVisibleDate(todayStamp, visibleDays));
  const todayKey = `${todayStamp.getFullYear()}-${String(todayStamp.getMonth() + 1).padStart(2, '0')}-${String(todayStamp.getDate()).padStart(2, '0')}`;
  // The phone list: every day of the shown month that has something in it.
  const agendaQuery = searchQuery.trim().toLowerCase();
  const agendaDays = weeks.flat()
    .filter(date => date.getMonth() === month)
    .map(date => ({
      date,
      key: dateKey(date),
      holidays: getHolidaysForCell(date),
      events: displayCategories
        .flatMap(cat => getEventsForCell(date, cat).map(event => ({ event, cat })))
        .filter(({ event }) => !agendaQuery || event._searchMatch),
    }))
    .filter(day => day.key === todayKey || day.events.length > 0 || (!agendaQuery && day.holidays.length > 0));
  const pastDays = agendaQuery ? [] : agendaDays.filter(day => day.key < todayKey && year === todayStamp.getFullYear() && month === todayStamp.getMonth());
  const renderAgendaDay = day => (
    <section key={day.key} className={`gantt-agenda-day${day.key === todayKey ? ' is-today' : ''}`}>
      <h2>{HEBREW_DAYS[day.date.getDay()]} {day.date.getDate()}.{day.date.getMonth() + 1}{day.key === todayKey && <span>היום</span>}</h2>
      {day.holidays.map(holiday => <p key={holiday.id || holiday.name} className="gantt-agenda-holiday">{holiday.name}</p>)}
      {day.events.map(({ event, cat }) => (
        <button key={event.id} type="button" style={{ '--event-color': eventColor(event, shownCategories) }} onClick={clicked => handleEventClick(clicked, event)}>
          <strong>{event.title}</strong><small>{cat}{event.certainty === 'tentative' ? ' · לא סגור' : ''}</small>
        </button>
      ))}
      {day.events.length === 0 && day.holidays.length === 0 && <p>אין אירועים היום.</p>}
    </section>
  );
  return (
    <div className="gantt-page">
      <Header title="לוח שנה" onPermissions={() => setShowPermissionsPanel(true)} />
      {showPermissionsPanel && <PagePermissionsPanel feature="calendar" onClose={() => setShowPermissionsPanel(false)} />}

      {actionError && <p className="calendar-action-error" role="alert">{actionError}</p>}
      <DriveSyncStatus schoolId={schoolId} kind="gantt" />
      <div className="gantt-controls">
        <div className="gantt-nav">
          <div className="gantt-select-wrap">
            <select
              value={month}
              onChange={e => setMonth(Number(e.target.value))}
              className="gantt-select"
            >
              {HEBREW_MONTHS.map((m, i) => (
                <option key={i} value={i}>{m}</option>
              ))}
            </select>
            <ChevronDown size={14} className="gantt-select-icon" />
          </div>
          <div className="gantt-select-wrap">
            <select
              value={year}
              onChange={e => setYear(Number(e.target.value))}
              className="gantt-select"
            >
              {years.map(y => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <ChevronDown size={14} className="gantt-select-icon" />
          </div>
          <button
            className="gantt-today-btn"
            onClick={handleToday}
            title="קפוץ להיום"
          >
            <CalendarDays size={14} />
            היום
          </button>
          <span className="gantt-academic-year" title={activeAcademicYear ? `שנת הלימודים הפעילה במוסד: ${academicYearDisplay(activeAcademicYear)}` : 'שנת הלימודים לפי החודש המוצג'}>
            {academicYearDisplay(academicYearForDate(new Date(year, month, 1)))}
          </span>
        </div>
        <div className="gantt-controls-actions">
          <div className="search-bar">
            <Search size={14} />
            <input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="חיפוש אירוע..."
              aria-label="חיפוש אירוע"
            />
            {searchQuery.trim() && (
              <span className="search-count">{searchMatchCount} תוצאות</span>
            )}
          </div>
          <button type="button" className="gantt-yearly-btn gantt-phone-switch" onClick={() => { setPhoneGrid(value => !value); if (!phoneGrid && year === todayStamp.getFullYear() && month === todayStamp.getMonth()) setPendingTodayNavigation(true); }}>{phoneGrid ? 'רשימה' : 'לוח מלא'}</button>
          {canCreateCalendar && <button type="button" className="gantt-yearly-btn" onClick={() => handleCellClick(nextVisibleDate(new Date(), visibleDays), displayCategories[0] || '')}><Plus size={16} /> אירוע חדש</button>}
          <div className="gantt-view-menu" ref={viewMenuRef}>
            <button type="button" className={`gantt-yearly-btn${filtersOpen || myClassOnly || filterCategory !== 'all' ? ' is-on' : ''}`} onClick={() => setFiltersOpen(value => !value)} aria-expanded={filtersOpen}>
              <Settings size={16} /> תצוגה <ChevronDown size={14} />
            </button>
            {filtersOpen && (
              <div className="gantt-view-panel" role="group" aria-label="אפשרויות תצוגה">
                {categories.length > 1 && (
                  <label>מה להציג
                    <select value={filterCategory} onChange={e => setFilterCategory(e.target.value)}>
                      <option value="all">כל הקטגוריות</option>
                      {shownCategories.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                    </select>
                  </label>
                )}
                <label className="gantt-view-check"><input type="checkbox" checked={myClassOnly} onChange={() => setMyClassOnly(value => !value)} /> רק הכיתה שלי</label>
                <button type="button" onClick={() => { setFiltersOpen(false); setYearlyOpen(true); }}>מבט על כל השנה</button>
                <button type="button" onClick={() => { setFiltersOpen(false); setShowDaySettings(!showDaySettings); }}>בחירת ימים בשבוע</button>
                {canCreateCalendar && <button type="button" onClick={() => { setFiltersOpen(false); setBankOpen(!bankOpen); }}>{bankOpen ? 'הסתרת בנק אירועים' : 'בנק אירועים מוכנים'}</button>}
                {permissions.categories_view && <button type="button" onClick={() => { setFiltersOpen(false); setCategoryOpen(true); }}>עריכת קטגוריות</button>}
                {permissions.holidays_view && <button type="button" onClick={() => navigate('/holidays')}>חופשות וחגים{holidays.length > 0 ? ` (${holidays.length} החודש)` : ''}</button>}
              </div>
            )}
          </div>
        </div>
      </div>

      {showDaySettings && (
        <div className="gantt-day-settings">
          <span className="gantt-day-settings-label">בחרו את הימים שיוצגו בלוח:</span>
          <div className="gantt-day-toggles">
            {ALL_DAY_INDICES.map(di => (
              <button
                key={di}
                className={`gantt-day-toggle ${visibleDays.includes(di) ? 'gantt-day-toggle--active' : ''}`}
                onClick={() => toggleDay(di)}
              >
                {HEBREW_DAYS[di]}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="calendar-workspace" data-phone-view={phoneGrid ? 'grid' : 'list'}>
        <section className="gantt-mobile-agenda" aria-label="אירועי החודש">
          {pastDays.length > 0 && <details><summary>ימים קודמים החודש ({pastDays.length})</summary>{pastDays.map(renderAgendaDay)}</details>}
          {agendaDays.filter(day => !pastDays.includes(day)).map(renderAgendaDay)}
          {agendaDays.length === 0 && <p>{agendaQuery ? 'לא נמצאו אירועים בחודש הזה.' : 'אין אירועים בחודש הזה.'}</p>}
        </section>
      {bankOpen && <EventBank onClose={()=>setBankOpen(false)} touchHandle={touchHandle} templates={templates} onSave={saveTemplates} onUse={openTemplate} busy={saving} canManage={canEditCalendar}/>}
      <div className={`gantt-table-wrap${revealed ? '' : ' gantt-table-wrap--loading'}${seenBefore ? ' gantt-table-wrap--instant' : ''}`} ref={tableRef} aria-busy={!revealed}>
        {!revealed && <div className="gantt-loading" role="status"><div className="loading-spinner" /><span>טוען את לוח השנה…</span></div>}
        <table className="gantt-table">
          <thead>
            <tr>
              <th className="gantt-category-col">שבוע</th>
              {visibleDays.map((di, vi) => (
                <th
                  key={di}
                  className="gantt-day-col"
                  style={{ width: `${(visibleColumnWidths[vi] / totalFlex) * 100}%` }}
                >
                  <div className="gantt-day-header">
                    <span>{HEBREW_DAYS[di]}</span>
                    <div
                      className="gantt-resize-handle"
                      onMouseDown={e => handleColumnResize(di, e)}
                    />
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week, wi) => {
              const weekStart = week[0].getDate();
              const weekEnd = week[6].getDate();
              const label = `${weekStart}-${weekEnd}`;

              return [
                // Date header row for this week
                <tr key={`dates-${wi}`} className="gantt-week-dates-row">
                  <td className="gantt-category-cell gantt-week-label">
                    <div className="gantt-week-num">שבוע {wi + 1}</div>
                    <div className="gantt-week-dates">{label}</div>
                  </td>
                  {visibleDays.map((di, vi) => {
                    const date = week[di];
                    const isCurrentMonth = date.getMonth() === month;
                    const isToday = dateKey(date) === dateKey(new Date());
                    // The cell the view stands on: today, or the next shown day when today is hidden.
                    const isFocusDay = dateKey(date) === focusDayKey;
                    return (
                      <td
                        key={di}
                        ref={isFocusDay ? todayCellRef : undefined}
                        tabIndex={isFocusDay ? -1 : undefined}
                        aria-current={isToday ? 'date' : undefined}
                        aria-selected={selectedDate ? dateKey(selectedDate) === dateKey(date) : undefined}
                        className={`gantt-date-header-cell ${!isCurrentMonth ? 'gantt-cell--dim' : ''} ${isToday ? 'gantt-cell--today' : ''} ${isToday && todayPulse ? 'gantt-cell--today-pulse' : ''} ${selectedDate && dateKey(selectedDate) === dateKey(date) ? 'gantt-cell--selected' : ''}`}
                        style={{ width: `${(visibleColumnWidths[vi] / totalFlex) * 100}%` }}
                      >
                        {(getHolidaysForCell(date)).length > 0 && (
                          <div className="gantt-holiday-tag" title={getHolidaysForCell(date).map(h => h.name).join(', ')}>
                            {getHolidaysForCell(date)[0].name}
                          </div>
                        )}
                        {getTasksForDate(date).map(task => (
                          <div
                            key={task.id}
                            className="gantt-task-tag"
                            title={`משימה: ${task.title}`}
                          >
                            ✓ {task.title}
                          </div>
                        ))}
                        {getMilestonesForDate(date).map(item => (
                          <button
                            key={`${item.initiativeId}_${item.id}`}
                            type="button"
                            className={`gantt-milestone-tag ${item.dateType === 'proposed' ? 'gantt-milestone-tag--proposed' : ''}`}
                            title={`${item.dateType === 'proposed' ? 'תאריך מוצע — ' : ''}${item.initiativeTitle}: ${item.title}`}
                            onClick={() => navigate(`/tasks?initiative=${item.initiativeId}`)}
                          >
                            ◆ {item.title}{item.dateType === 'proposed' ? ' (מוצע)' : ''}
                          </button>
                        ))}
                        <span className="gantt-date-header-num">{date.getDate()}.{date.getMonth() + 1}</span>
                      </td>
                    );
                  })}
                </tr>,
                // Category rows
                ...displayCategories.map((cat, ci) => {
                const rowKey = `${wi}-${ci}`;
                const isEmptyRow = visibleDays.every(di => getEventsForCell(week[di], cat).length === 0);
                const rowH = rowHeights[rowKey] || (isEmptyRow ? 22 : 30);

                return (
                  <tr key={rowKey} className={`${ci === 0 ? 'gantt-week-start' : ''} ${isEmptyRow ? 'gantt-row--empty' : ''}`}>
                    <th scope="row" className="gantt-row-cat">{cat}</th>
                    {visibleDays.map((di, vi) => {
                      const date = week[di];
                      const isCurrentMonth = date.getMonth() === month;
                      const isToday = dateKey(date) === dateKey(new Date());
                      const cellEvents = getEventsForCell(date, cat);
                      const isHoliday = (holidaysByDate[dateKey(date)] || []).some(h => h.isVacation && !h.isSchoolDay);
                      const isLastVisible = vi === visibleDays.length - 1;

                      return (
                        <td
                          key={di}
                          data-calendar-date={dateKey(date)} data-calendar-category={cat}
                          className={`gantt-cell ${!isCurrentMonth ? 'gantt-cell--dim' : ''} ${isToday ? 'gantt-cell--today' : ''} ${isHoliday ? 'gantt-cell--holiday' : ''}`}
                          style={{
                            width: `${(visibleColumnWidths[vi] / totalFlex) * 100}%`,
                            height: rowH
                          }}
                          tabIndex={canCreateCalendar ? 0 : undefined}
                          {...bindCalendarMenu(date, cat, null, () => handleCellClick(date, cat))}
                          onDragOver={event=>{if(event.dataTransfer.types.includes('application/x-zoko-calendar')){event.preventDefault();event.currentTarget.classList.add('calendar-drop');}}}
                          onDragLeave={event=>event.currentTarget.classList.remove('calendar-drop')}
                          onDrop={event=>dropCalendar(event,date,cat)}
                          onClick={() => handleCellClick(date, cat)}
                        >
                          {cellEvents.map(ev => (
                            <div
                              key={ev.id}
                              role="button" tabIndex={0}
                              draggable={canEditCalendar && !saving}
                              onDragStart={event=>{event.stopPropagation();setTooltip(null);event.dataTransfer.setData('application/x-zoko-calendar',JSON.stringify({eventId:ev.id}));event.dataTransfer.effectAllowed='move';}}
                              {...bindCalendarMenu(date, cat, ev, event => handleEventClick(event, ev))}
                              className={`gantt-event ${ev.certainty === 'tentative' ? 'gantt-event--tentative' : ''} ${searchQuery.trim() ? (ev._searchMatch ? 'gantt-event--highlight' : 'gantt-event--dim') : ''}`}
                              style={{ '--event-color': eventColor(ev, shownCategories) }}
                              onClick={e => handleEventClick(e, ev)}
                              onMouseEnter={e => handleMouseEnter(e, ev)}
                              onMouseLeave={handleMouseLeave}
                            >
                              {canEditCalendar && <button className="calendar-touch-grip" type="button" aria-label={`גרירת ${ev.title}`} {...touchHandle({eventId:ev.id})}>⠿</button>}{ev.certainty === 'tentative' && <span className="gantt-event-tag">לא סגור</span>}<span className="gantt-event-title">{ev.title}</span>
                            </div>
                          ))}
                          {isLastVisible && (
                            <div
                              className="gantt-row-resize-handle"
                              onMouseDown={e => handleRowResize(rowKey, e)}
                            />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
              ];
            })}
          </tbody>
        </table>
      </div>
      </div>

      {categoryOpen && <CalendarDialog title="קטגוריות לוח שנה" onClose={()=>setCategoryOpen(false)}><CategoryManager/></CalendarDialog>}
      {tooltip && (
        <div
          className="gantt-tooltip"
          style={{
            left: tooltip.x,
            top: tooltip.y,
            transform: 'translate(-50%, -100%)'
          }}
        >
          <strong>{tooltip.event.title}</strong>
          {tooltip.event.time && <span>{tooltip.event.time}</span>}
          {tooltip.event.description && <p>{tooltip.event.description}</p>}
        </div>
      )}

      {modalOpen && (
        <EventModal
          event={editingEvent || templateDraft}
          date={selectedDate}
          category={selectedCategory}
          categories={categories}
          colors={EVENT_SWATCHES}
          schoolId={schoolId}
          error={actionError}
          saving={saving}
          onSave={handleSaveEvent}
          onDelete={editingEvent && canDeleteCalendar ? handleDeleteEvent : null}
          onClose={() => setModalOpen(false)}
        />
      )}

      {yearlyOpen && (
        <YearlyOverview
          year={year}
          schoolId={schoolId}
          categories={shownCategories}
          onClose={() => setYearlyOpen(false)}
        />
      )}
    </div>
  );
}
