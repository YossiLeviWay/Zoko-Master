// Tools the Worker may PROPOSE. The browser confirms and writes. Document text is not a user turn.
// People do not know record ids. Every id field has a name twin (className, staffName, taskTitle...);
// the browser, which reads the school's records with the user's own permissions, turns the name into the id.
export const NAME_FIELDS = Object.freeze({
  classId: 'className', taskId: 'taskTitle', assigneeId: 'assigneeName', ownerId: 'ownerName', teamId: 'teamName',
  userId: 'staffName', teacherId: 'teacherName', studentId: 'studentName', memberIds: 'memberNames', informIds: 'informNames', statusId: 'statusLabel', fileId: 'className',
  eventId: 'eventTitle',
});
const NAME_HINT = ' אפשר לזהות לפי שם (שדות שמסתיימים ב־Name / Title / Label) במקום מזהה. אין לבקש מהמשתמש מזהה.';
function withNames(tools) {
  return Object.fromEntries(Object.entries(tools).map(([name, spec]) => {
    const twins = Object.keys(spec.properties).filter(key => NAME_FIELDS[key]);
    if (!twins.length) return [name, spec];
    const properties = { ...spec.properties };
    for (const key of twins) properties[NAME_FIELDS[key]] ||= ['memberIds', 'informIds'].includes(key) ? { type: 'array', items: { type: 'string' } } : { type: 'string' };
    return [name, { ...spec, description: spec.description + NAME_HINT, properties, required: (spec.required || []).filter(key => !NAME_FIELDS[key]) }];
  }));
}

export const V1_TOOLS = Object.freeze(withNames({
  create_personal_task: { write: true, keys: ['tasks.create'], description: 'הצע משימה אישית. לא שומר כלום.', properties: { title: { type: 'string' }, dueDate: { type: 'string' }, description: { type: 'string' } }, required: ['title'] },
  create_school_task: { write: true, keys: ['tasks.create'], description: 'הצע משימת מוסד אחת לאדם אחד או לצוות. לא שומר כלום. לכמה נושאים קרא לכלי פעם אחת לכל נושא. description: כל הפרטים שהמשתמש כתב על הנושא, בלי לקצר. informNames: אנשי צוות נוספים מרשימת הסגל שתפקידם או כיתתם נוגעים למשימה וכדאי שיראו אותה.', properties: { title: { type: 'string' }, dueDate: { type: 'string' }, description: { type: 'string' }, assigneeId: { type: 'string' }, teamId: { type: 'string' }, informIds: { type: 'array', items: { type: 'string' } } }, required: ['title'] },
  update_task_fields: { write: true, keys: ['tasks.editAll', 'tasks.create'], description: 'הצע עדכון כותרת, תיאור או תאריך של משימה אחת.', properties: { taskId: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, dueDate: { type: 'string' } }, required: ['taskId'] },
  set_task_status: { write: true, keys: ['tasks.editAll', 'tasks.viewOwn'], description: 'הצע שינוי סטטוס של משימה אחת.', properties: { taskId: { type: 'string' }, status: { type: 'string', enum: ['todo', 'in_progress', 'done'] } }, required: ['taskId', 'status'] },
  set_task_assignee: { write: true, keys: ['tasks.assign'], description: 'הצע שיוך אחראי אחד למשימה.', properties: { taskId: { type: 'string' }, assigneeId: { type: 'string' }, assigned: { type: 'boolean' } }, required: ['taskId', 'assigneeId'] },
  read_attendance: { write: false, keys: ['attendance_view', 'attendance_edit'], description: 'הצע לקרוא נוכחות של תלמיד אחד בטווח תאריכים, כולל קודים והערות.', properties: { studentId: { type: 'string' }, studentName: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, classId: { type: 'string' } }, required: ['from', 'to'] },
  edit_attendance_cell: { write: true, keys: ['attendance_edit'], description: 'הצע עדכון סטטוס של תא נוכחות אחד. לא סימון קבוצתי.', properties: { fileId: { type: 'string' }, studentId: { type: 'string' }, dateKey: { type: 'string' }, statusId: { type: 'string' } }, required: ['fileId', 'studentId', 'dateKey'] },
  edit_attendance_note: { write: true, keys: ['attendance_edit'], description: 'הצע הוספה או עריכה של הערה בתא נוכחות אחד, בלי לשנות את הסטטוס.', properties: { fileId: { type: 'string' }, studentId: { type: 'string' }, dateKey: { type: 'string' }, note: { type: 'string' } }, required: ['fileId', 'studentId', 'dateKey', 'note'] },
  read_calendar: { write: false, keys: ['calendar.view', 'calendar_view'], description: 'הצע לקרוא אירועי גאנט בטווח תאריכים.', properties: { from: { type: 'string' }, to: { type: 'string' }, grade: { type: 'string' } }, required: ['from', 'to'] },
  create_calendar_event: { write: true, keys: ['calendar.create', 'calendar.edit', 'calendar_edit'], description: 'הצע יצירת אירוע אחד בגאנט. certainty confirmed כברירת מחדל, tentative הוא לא סגור.', properties: { title: { type: 'string' }, date: { type: 'string' }, category: { type: 'string' }, description: { type: 'string' }, grade: { type: 'string' }, certainty: { type: 'string', enum: ['confirmed', 'tentative'] } }, required: ['title', 'date'] },
  create_follow_up: { write: true, keys: ['tasks.create'], description: 'הצע מעקב (פולו-אפ) למשימה או לאירוע: סטטוס, אחראי, תאריך, צעד הבא, הערות.', properties: { title: { type: 'string' }, sourceType: { type: 'string', enum: ['task', 'event'] }, sourceId: { type: 'string' }, status: { type: 'string' }, ownerId: { type: 'string' }, dueDate: { type: 'string' }, nextStep: { type: 'string' }, notes: { type: 'string' } }, required: ['title', 'dueDate'] },
  // Student names stay in the browser: the list is shown to the user and is never sent back to the model.
  list_class_students: { write: false, client: true, keys: ['students.view', 'students_view', 'classes.update', 'classes_update'], description: 'הצג למשתמש רשימה שמית של תלמידי כיתה (לפי שם הכיתה) או של שכבה שלמה (gradeLevel, למשל י״ב). בלי שדות: כל הכיתות. הרשימה מוצגת במסך המשתמש בלבד ואינה חוזרת אליך. זה הכלי לכל בקשה לרשימת תלמידים או לשאלה מי לומד בכיתה.', properties: { classId: { type: 'string' }, gradeLevel: { type: 'string' } } },
  // Records about people are read in the browser with the user's own permissions. Pupils' names are replaced there by
  // stand-ins (תלמיד#1) before anything reaches the model, and put back on the user's screen.
  student_overview: { write: false, client: true, analyse: true, keys: ['students.view', 'students_view', 'attendance_view', 'grades.view'], description: 'קרא תמונת מצב של תלמיד אחד: כיתה, מסלול, נוכחות (סיכום, מגמה, הערות) וציונים. הנתונים יוחזרו אליך בעילום שם לניתוח. קרא לכלי בכל שאלה על מצבו של תלמיד; אל תאמר שאין נתונים.', properties: { studentId: { type: 'string' } }, required: ['studentId'] },
  class_overview: { write: false, client: true, analyse: true, keys: ['students.view', 'students_view', 'attendance_view', 'classes.update', 'classes_update'], description: 'קרא תמונת מצב של כיתה אחת: מחנך, מספר תלמידים, נוכחות וציונים לכל תלמיד, ותלמידים שדורשים תשומת לב. הנתונים יוחזרו אליך בעילום שם לניתוח.', properties: { classId: { type: 'string' } }, required: ['classId'] },
  staff_overview: { write: false, client: true, analyse: true, keys: ['staff_view', 'staff.view', 'staff_edit', 'tasks.editAll'], description: 'קרא תמונת מצב של איש צוות אחד: תפקיד, כיתות, צוותים, משימות פתוחות ובאיחור. לשאלות על עומס, אחריות או מעקב אחרי איש צוות.', properties: { userId: { type: 'string' } }, required: ['userId'] },
  create_class: { write: true, keys: ['classes.create', 'classes_create'], description: 'הצע יצירת כיתה אחת.', properties: { name: { type: 'string' }, gradeLevel: { type: 'string' }, academicYear: { type: 'string' } }, required: ['name'] },
  update_class: { write: true, keys: ['classes.update', 'classes_update'], description: 'הצע עדכון שם, שכבה או מחנך של כיתה אחת.', properties: { classId: { type: 'string' }, name: { type: 'string' }, gradeLevel: { type: 'string' }, teacherId: { type: 'string' } }, required: ['classId'] },
  create_team: { write: true, keys: ['teams_edit'], description: 'הצע יצירת צוות אחד.', properties: { name: { type: 'string' }, description: { type: 'string' } }, required: ['name'] },
  add_team_members: { write: true, keys: ['teams_edit'], description: 'הצע הוספת חברים לצוות, בלי להחליף את הרשימה.', properties: { teamId: { type: 'string' }, memberIds: { type: 'array', items: { type: 'string' } } }, required: ['teamId', 'memberIds'] },
  add_staff: { write: true, keys: ['staff_edit'], description: 'הצע הזמנת איש צוות. לא שומר סיסמה ולא מוחק.', properties: { fullName: { type: 'string' }, email: { type: 'string' }, role: { type: 'string', enum: ['viewer', 'editor'] } }, required: ['fullName', 'email'] },
  update_staff: { write: true, keys: ['staff_edit'], description: 'הצע עדכון שם, טלפון או תפקיד תיאורי של איש צוות.', properties: { userId: { type: 'string' }, fullName: { type: 'string' }, phone: { type: 'string' }, jobTitle: { type: 'string' } }, required: ['userId'] },
  set_staff_role: { write: true, keys: ['staff_edit'], description: 'הצע שינוי תפקיד מערכת לצופה או עורך בלבד.', properties: { userId: { type: 'string' }, role: { type: 'string', enum: ['viewer', 'editor'] } }, required: ['userId', 'role'] },
  set_staff_permission: { write: true, keys: ['staff_edit'], description: 'הצע מתן (granted true) או הסרה (granted false) של הרשאה אחת לאיש צוות. permission: מפתח ההרשאה או שמה בעברית כפי שהמשתמש כתב, למשל "עריכת תלמידים" או students.update. לכמה הרשאות קרא לכלי פעם אחת לכל הרשאה.', properties: { userId: { type: 'string' }, permission: { type: 'string' }, granted: { type: 'boolean' } }, required: ['userId', 'permission'] },
  deactivate_staff: { write: true, keys: ['staff_edit'], description: 'הצע השבתה או הפעלה. אין מחיקת משתמש.', properties: { userId: { type: 'string' }, active: { type: 'boolean' } }, required: ['userId'] },
  remove_staff: { write: true, keys: ['staff.remove', 'staff_delete', 'staff_edit'], description: 'הצע הסרת הגישה של איש צוות לבית הספר. החשבון עצמו לא נמחק.', properties: { userId: { type: 'string' } }, required: ['userId'] },
  create_student: { write: true, keys: ['students.create', 'students_create'], description: 'הצע הוספת תלמיד חדש לכיתה אחת. firstName, lastName ושם הכיתה חובה.', properties: { firstName: { type: 'string' }, lastName: { type: 'string' }, classId: { type: 'string' }, idNumber: { type: 'string' }, phone: { type: 'string' }, parentPhone: { type: 'string' }, joinedAt: { type: 'string' } }, required: ['firstName', 'lastName', 'classId'] },
  update_student: { write: true, keys: ['students.update', 'students_update', 'students.edit', 'students_edit'], description: 'הצע עדכון פרטים של תלמיד אחד: שם, מספר מזהה, טלפון או טלפון הורה. העברת כיתה היא כלי נפרד.', properties: { studentId: { type: 'string' }, firstName: { type: 'string' }, lastName: { type: 'string' }, idNumber: { type: 'string' }, phone: { type: 'string' }, parentPhone: { type: 'string' } }, required: ['studentId'] },
  transfer_student: { write: true, keys: ['students.transferClass', 'students_transfer_class'], description: 'הצע העברת תלמיד אחד לכיתה אחרת באותה שנת לימודים. classId: כיתת היעד.', properties: { studentId: { type: 'string' }, classId: { type: 'string' }, reason: { type: 'string' } }, required: ['studentId', 'classId'] },
  set_student_status: { write: true, keys: ['students.archive', 'students_archive', 'students.markWithdrawn', 'students.markDropout', 'students.markGraduate', 'students.restore'], description: 'הצע שינוי מצב של תלמיד אחד: archived (העברה לארכיון, גם כשמבקשים "למחוק" תלמיד), withdrawn (פרש), dropout (נשר), transferred (עבר בית ספר), graduated (בוגר), active (החזרה לפעילות). לא מוחק מידע.', properties: { studentId: { type: 'string' }, status: { type: 'string', enum: ['archived', 'withdrawn', 'dropout', 'transferred', 'graduated', 'active'] }, reason: { type: 'string' }, note: { type: 'string' } }, required: ['studentId', 'status'] },
  delete_student: { write: true, keys: ['students.archive', 'students_archive'], description: 'הצע מחיקה לצמיתות של תלמיד שכבר בארכיון או שפרש. רק למנהל, ורק כשהמשתמש ביקש במפורש מחיקה לצמיתות. בכל בקשה אחרת למחוק תלמיד השתמש ב־set_student_status עם archived.', properties: { studentId: { type: 'string' } }, required: ['studentId'] },
  add_student_note: { write: true, keys: ['students.addNotes', 'students_add_notes'], description: 'הצע הוספת הערה לתיק של תלמיד אחד. visibility: class_staff (צוות הכיתה, ברירת מחדל) או school_admin (הנהלה בלבד).', properties: { studentId: { type: 'string' }, content: { type: 'string' }, visibility: { type: 'string', enum: ['class_staff', 'school_admin'] } }, required: ['studentId', 'content'] },
  delete_task: { write: true, keys: ['tasks.editAll', 'tasks_edit', 'tasks.create'], description: 'הצע מחיקת משימה אחת.', properties: { taskId: { type: 'string' } }, required: ['taskId'] },
  update_calendar_event: { write: true, keys: ['calendar.edit', 'calendar_edit'], description: 'הצע עדכון אירוע אחד בגאנט: כותרת, תאריך, תיאור או מצב. eventDate: התאריך הנוכחי של האירוע, לזיהוי.', properties: { eventId: { type: 'string' }, eventDate: { type: 'string' }, title: { type: 'string' }, date: { type: 'string' }, description: { type: 'string' }, certainty: { type: 'string', enum: ['confirmed', 'tentative'] } }, required: ['eventId'] },
  delete_calendar_event: { write: true, keys: ['calendar.edit', 'calendar_edit'], description: 'הצע מחיקת אירוע אחד מהגאנט. eventDate: תאריך האירוע, לזיהוי.', properties: { eventId: { type: 'string' }, eventDate: { type: 'string' } }, required: ['eventId'] },
  archive_class: { write: true, keys: ['classes.archive', 'classes_archive'], description: 'הצע העברת כיתה לארכיון (archived true) או החזרה ממנו (archived false). לא מוחק תלמידים.', properties: { classId: { type: 'string' }, archived: { type: 'boolean' } }, required: ['classId'] },
  remove_team_members: { write: true, keys: ['teams_edit'], description: 'הצע הוצאת חברים מצוות.', properties: { teamId: { type: 'string' }, memberIds: { type: 'array', items: { type: 'string' } } }, required: ['teamId', 'memberIds'] },
  delete_team: { write: true, keys: ['teams_edit'], description: 'הצע מחיקת צוות אחד. המשימות והאנשים לא נמחקים.', properties: { teamId: { type: 'string' } }, required: ['teamId'] },
  create_staff_question: { write: true, keys: ['tasks.assignMandatory'], description: 'הצע שאלה או משימה קבועה לצוות, שחוזרת בכל יום לימודים (every day) או פעם בשבוע (every week, weekday 0 ראשון עד 4 חמישי). אנשי הצוות עונים בלחיצה: כן, חלקית, לא. בלי memberNames היא נשלחת לכל המחנכים. contact true רק כשהשאלה היא אם יצרו קשר עם תלמידים שחסרו: תשובת כן נרשמת בדף הנוכחות.', properties: { title: { type: 'string' }, every: { type: 'string', enum: ['day', 'week'] }, weekday: { type: 'number' }, memberIds: { type: 'array', items: { type: 'string' } }, contact: { type: 'boolean' } }, required: ['title', 'every'] },
  message_principal: { write: true, keys: ['tasks.viewOwn'], description: 'הצע הודעה מהמשתמש למנהל בית הספר. text: ההודעה בלשון המשתמש.', properties: { text: { type: 'string' } }, required: ['text'] },
  set_legend_item: { write: true, keys: ['attendance_edit'], description: 'הצע הוספת קוד למקרא הנוכחות, או שינוי השם של קוד קיים. code: עד 4 תווים. effect: present, absent, excused_absence, approved_activity או neutral (פעולת מעקב). בלי שם כיתה: בכל הכיתות.', properties: { code: { type: 'string' }, label: { type: 'string' }, effect: { type: 'string', enum: ['present', 'absent', 'excused_absence', 'approved_activity', 'neutral'] }, classId: { type: 'string' } }, required: ['code', 'label'] },
  set_dashboard_layout: { write: true, keys: ['tasks.viewOwn'], description: 'הצע שינוי סידור הדשבורד של המשתמש עצמו בלבד: הוספה, הסרה, הזזה או גודל.', properties: { op: { type: 'string', enum: ['add', 'remove', 'move', 'resize'] }, type: { type: 'string' }, path: { type: 'string' }, size: { type: 'string', enum: ['half', 'full'] }, index: { type: 'number' }, direction: { type: 'string', enum: ['up', 'down'] } }, required: ['op'] },
}));

const WRITE_ASK = /(?:סמן|עדכן|עדכני|צור|צרי|הוסף|הוסיפי|תעד|תעדי|שנה|שני|קבע|קבעי|הכן|הכיני|פתח|פתחי|רשום|רשמי|ערוך|ערכי|תיצור|תפתח|תסדר|סדר |תכין|תוסיף|תעדכן|תקבע|תרשום|תחלק|חלק |שבץ|תשבץ|תגדיר|הגדר|להגדיר|תחליף|החלף|להחליף|העבר|תעביר|להעביר|מחק|תמחק|למחוק|שייך|תשייך|לשייך|תקן|תתקן|לתקן|הכנס|תכניס|להכניס|לעדכן|לשנות|להוסיף|ליצור|לקבוע|לסמן|הסר|תסיר|להסיר|הורד|תוריד|להוריד|בטל|תבטל|לבטל|ארכב|תארכב|לארכב|ארכיון|הענק|תעניק|להעניק|תן |תני |לתת|שלול|תשלול|לשלול|הזז|תזיז|להזיז|דחה|תדחה|לדחות|הקדם|תקדים|להקדים|הוצא|תוציא|להוציא|השבת|תשבית|להשבית|הפעל|תפעיל|להפעיל|החזר|תחזיר|להחזיר|הרשה|תרשה|לאפשר|שלח|שלחי|תשלח|לשלוח|שאל |שאלי |תשאל|לשאול|הודע|תודיע|להודיע|תמסור|למסור|תזכיר|להזכיר|קלוט|תקלוט|לקלוט|סיים|תסיים|לסיים|\bdelete\b|\bremove\b|\bcreate\b|\badd\b|\bupdate\b)/iu;
const READ_ASK = /(?:מה |מי |איך |סכם|סכמי|הצג|הראה|כמה |נוכחות|אירוע|גאנט|לוח|מקרא|רשימ|תלמיד|כיתה|כיתות|שכב|מצב|ספר|תמונ|נתונ|ציונ|נוכח|חיסור|נעדר|עומס|ממוצע|בדוק|תבדוק|נתח|תנתח|סיכום)/u;

export const BATCH_LIMIT = 12;
const BATCH_TOOLS = new Set(['create_personal_task', 'create_school_task', 'create_calendar_event', 'create_follow_up']);

// A tool call is kept only when the person asked for it. Text inside a file or a task is not a request.
// `earlierText` is the user's previous message: an answer to Zoki's clarifying question
// ("the class is called X") continues the request that came before it.
export function guardProposals(userText, proposals = [], earlierText = '') {
  const text = String(userText || '');
  const write = WRITE_ASK.test(text) || WRITE_ASK.test(String(earlierText || ''));
  const read = write || READ_ASK.test(text);
  const kept = proposals.filter(item => {
    const spec = V1_TOOLS[item?.tool];
    if (!spec) return false;
    return spec.write ? write : read;
  });
  // A list of topics becomes one card per topic; anything else stays a single action.
  return kept.every(item => BATCH_TOOLS.has(item.tool)) ? kept.slice(0, BATCH_LIMIT) : kept.slice(0, 1);
}

export function v1ToolsFor(heldKeys = []) {
  const held = new Set(heldKeys);
  return Object.entries(V1_TOOLS).filter(([, spec]) => spec.keys.some(key => held.has(key))).map(([name]) => name);
}
