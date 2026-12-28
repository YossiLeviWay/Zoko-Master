// What Zoki opens with when someone signs in: one short question at a time, chosen by the person's own role and work.
// Pure: the component loads the data and carries out the answers.
import { whoFor } from '../../worker/src/roleMap.js';

export const TASK_CREATED = 'zoki:task-created';
// A new task tells Zoki, who then checks whether someone in the school is responsible for its topic.
export function announceTask(schoolId, id) {
  if (typeof window === 'undefined' || !id) return;
  window.dispatchEvent(new CustomEvent(TASK_CREATED, { detail: { schoolId, id } }));
}

const LIMIT = { task: 3, check: 2, role: 5, who: 2 };
const isOpen = task => !['done', 'completed', 'archived', 'cancelled'].includes(task.status);
const short = day => `${Number(day.slice(8, 10))}.${Number(day.slice(5, 7))}`;
export const isMine = (task, uid) => (task._source === 'personal' ? true : (task.assigneeIds || []).includes(uid));
const hasOwner = task => Boolean(task.assigneeIds?.length || task.teamId || task.assigneeTeamId || task.assigneeType === 'all_school');

// The words of a title worth remembering as a topic: no dates, no filler.
const FILLER = new Set(['של', 'את', 'עם', 'על', 'עד', 'לא', 'כל', 'יש', 'לגבי', 'בנושא', 'לטפל', 'טיפול', 'לבדוק', 'בדיקה', 'להכין', 'הכנת', 'הכנה', 'לשלוח', 'לעדכן', 'עדכון', 'לסיים', 'לדבר', 'לתאם', 'תיאום', 'להזמין', 'משימה', 'דחוף', 'היום', 'מחר', 'השבוע']);
export const topicOf = title => String(title || '').split(/\s+/u).map(word => word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))
  .filter(word => word.length > 1 && !FILLER.has(word)).slice(0, 3).join(' ');

export function greetingQueue({ data = {}, tasks = [], routines = [], uid, today, handled = new Set(), created = [] }) {
  const manager = data.manager === true;
  const fresh = list => list.filter(item => !handled.has(item.key));
  const who = (task, isNew) => {
    const match = whoFor(`${task.title} ${task.description || ''}`, data.map, data.classes);
    const people = (match?.people || []).filter(person => (data.staff || []).some(item => item.id === person.uid));
    return { key: `who_${task.id}`, kind: 'who', task, isNew, people, reason: match?.reason || '', roleId: people.length ? '' : match?.roleId || '' };
  };
  // Already the principal's own topic: nothing to ask.
  const newTasks = manager ? fresh(tasks.filter(task => created.includes(task.id) && isOpen(task) && !hasOwner(task)).map(task => who(task, true)).filter(item => !item.people.some(person => person.uid === uid))) : [];
  const due = fresh(tasks.filter(task => isOpen(task) && task.dueDate && task.dueDate.slice(0, 10) <= today && isMine(task, uid) && !created.includes(task.id))
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate))
    .map(task => ({ key: `task_${task.id}`, kind: 'task', task, when: task.dueDate.slice(0, 10) === today ? 'להיום' : `היה עד ${short(task.dueDate)}` })));
  const asked = fresh(routines.map(item => ({ key: `routine_${item.id}`, kind: 'routine', id: item.id, title: item.title })));
  const checks = fresh((data.checks || []).map(item => ({ key: `check_${item.id}`, kind: 'check', ...item })));
  const roles = manager ? fresh((data.missing || []).map(item => ({ key: `role_${item.roleId}`, kind: 'role', ...item }))) : [];
  const waiting = manager ? fresh(tasks.filter(task => task._source === 'organization' && isOpen(task) && !hasOwner(task) && !created.includes(task.id)).map(task => who(task, false))) : [];
  // Five roles at a time, then Zoki asks whether to go on.
  const asks = [...handled].filter(key => key.startsWith('role_')).length;
  const left = LIMIT.role - asks;
  const rolesNow = left > 0 || handled.has('more') ? roles.slice(0, Math.max(left, 1)) : [];
  const more = roles.length && !rolesNow.length ? fresh([{ key: 'more', kind: 'more', count: roles.length }]) : [];
  const queue = [...newTasks, ...asked, ...due.slice(0, LIMIT.task), ...checks.slice(0, LIMIT.check), ...rolesNow, ...waiting.slice(0, LIMIT.who), ...more];
  return { queue, total: newTasks.length + asked.length + due.length + checks.length + roles.length + waiting.length };
}

export function hello(name, minutes) {
  const part = minutes < 300 ? 'לילה טוב' : minutes < 720 ? 'בוקר טוב' : minutes < 1020 ? 'צהריים טובים' : 'ערב טוב';
  const first = String(name || '').trim().split(/\s+/u)[0];
  return first ? `${part}, ${first}` : part;
}
