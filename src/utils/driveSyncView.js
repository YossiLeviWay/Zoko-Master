// Plain words for the sync screen.
export const SYNC_ERRORS = Object.freeze({
  'sheets-api-disabled': 'צריך להפעיל את Google Sheets API בפרויקט של האפליקציה.',
  'sheet-not-native': 'הקובץ הוא Excel. בקובץ: ‏File ← Save as Google Sheets, ואז להדביק את הקישור החדש.',
  'sheet-no-access': 'אין גישה לקובץ. צריך לשתף אותו, כעורך, עם הכתובת שמופיעה כאן.',
  'sheet-not-found': 'הקובץ לא נמצא. בדקו את הקישור.',
  'sheet-link-invalid': 'זה לא קישור לקובץ Google Sheets.',
  'sheet-tab-missing': 'הלשונית לא נמצאה בקובץ.',
  'sheet-busy': 'Google עמוס כרגע. זה ינסה שוב לבד.',
  'preview-first': 'קודם מריצים בדיקה, ואז מפעילים.',
  'stop-first': 'קודם עוצרים את הסנכרון, ואז משנים חיבור.',
  'sync-busy': 'סנכרון כבר רץ. נסו שוב בעוד דקה.',
  'not-found': 'השרת של זוקי עוד לא עודכן לגרסה הזו.',
  'permission-denied': 'רק מנהל יכול לשנות את זה.',
});
export const errorText = code => SYNC_ERRORS[code] || 'לא הצלחתי. נסו שוב.';

export const SYNC_PARTS = Object.freeze([{ kind: 'attendance', title: 'מיפוי ונוכחות' }, { kind: 'gantt', title: 'גאנט שנתי' }, { kind: 'grades', title: 'ציונים' }]);

export function statusLine(part) {
  if (!part?.sheetId) return 'לא מחובר';
  if (part.state?.error) return errorText(part.state.error);
  if (part.file?.error) return errorText(part.file.error);
  if (part.mode === 'on') return part.state?.at ? `פעיל · עודכן ${new Date(part.state.at).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' })}` : 'פעיל';
  return part.state?.previewAt ? 'נבדק, עוד לא פעיל' : 'מחובר, מחכה לבדיקה';
}

export function reportLines(report) {
  if (!report) return [];
  const trial = report.mode !== 'on';
  const many = (list, label) => (list?.length ? `${label}: ${list.slice(0, 10).join(', ')}${list.length > 10 ? ` ועוד ${list.length - 10}` : ''}` : '');
  return [
    `${trial ? 'ייכנסו' : 'נכנסו'} לאפליקציה: ${report.toApp || 0} · ${trial ? 'ייכנסו' : 'נכנסו'} לקובץ: ${report.toSheet || 0}`,
    report.conflicts?.length ? `ערכים שונים בשני הצדדים (הקובץ קובע): ${report.conflicts.length}` : '',
    many(report.moves, 'העברות כיתה'), many(report.renames, 'שינויי שם'),
    many(report.appOnly, 'באפליקציה ולא בקובץ'), many(report.missing?.map(item => item.name), 'נעלמו מהקובץ (לא נמחק דבר)'),
    ...(report.classes || []).filter(item => item.tab).map(item => `${item.name}: ${item.matched} עמודות מחוברות${item.unmatched?.length ? `, ${item.unmatched.length} לא` : ''}`),
    ...(report.notes || []),
  ].filter(Boolean);
}
