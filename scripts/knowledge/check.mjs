// Asks the library real staff questions and checks that the expected page is among the first results.
//   LIBRARY_URL=... LIBRARY_TOKEN=... node scripts/knowledge/check.mjs
const QUESTIONS = [
  ['מה התפקיד של המת״ל?', 'matal'],
  ['איך מחלק המתל את הזמן שלו בין תלמידים למורים', 'matal'],
  ['מי משתתף בוועדה מלווה ומתי היא מתכנסת', 'vaada|matal'],
  ['אילו בעלי תפקידים חובה למנות בבית הספר', 'baaley-tafkidim|tafkidim'],
  ['כמה נקודות זכות צריך לדרגת קידום', 'baaley-tafkidim|oz-letmura|tafkidim'],
  ['מה עושים כשתלמיד מורחק מבית הספר', 'cherum-harchakat-talmid'],
  ['חובת דיווח על פגיעה בקטין', 'cherum-chovat-divuach|cherum'],
  ['מה תפקיד רכז החניכות', 'chanichut'],
  ['איך מלווים מורה חדש בשנה הראשונה', 'shana-rishona|honchim|morim-honchim'],
  ['מתי מבחני הבגרות השנה', 'luach-mivchanim|bagrut'],
  ['מהי תכנית החינוך החברתי', 'chevrati'],
  ['איך בונים תכנית עבודה שנתית לרכז פדגוגי', 'rakaz-tochnit'],
  ['מה זה עוז לתמורה', 'oz-letmura'],
  ['גמול השתלמות למורים', 'hishtalmut'],
  ['מה עושים בלמידה מרחוק בחירום', 'cherum-lemida-merachok|lemida-merachok|nihul-merachok|emergency'],
  ['שעות לימוד בכיתה ט', 'ogdan-tet|ogdan-shaot'],
  ['איך תלמיד בוחר מגמה', 'bchirat-megama|ogdan-megama|ogdan-magamot'],
  ['תקציב בית הספר סעיפים', 'takziv'],
  ['שיעורי חינוך לכיתה יב פרידה', 'chaka-yb|preda-yb|chevrati-prida'],
  ['מניעת נשירה של תלמידים', ''],
  ['מבחני גמר במתמטיקה', 'math-gmar|gmar'],
  ['התאמות לתלמידים עם לקויות למידה בבחינות', 'cherum-lekuyot-lemida|matal|lekuyot'],
];
const base = process.env.LIBRARY_URL;
const token = process.env.LIBRARY_TOKEN;
let hit = 0;
let counted = 0;
for (const [query, expect] of QUESTIONS) {
  const response = await fetch(`${base}/v1/library/search`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-library-token': token }, body: JSON.stringify({ query }) });
  const { passages = [] } = await response.json();
  const top = passages.slice(0, 5);
  const ok = expect ? top.some(item => new RegExp(expect, 'u').test(item.url)) : null;
  if (ok !== null) { counted += 1; if (ok) hit += 1; }
  console.log(`${ok === null ? '·' : ok ? '✓' : '✗'} ${query}\n   ${top.slice(0, 3).map(item => `${item.score.toFixed(2)} ${item.url.split('/').pop()} — ${item.section || item.title}`).join('\n   ')}`);
}
console.log(`\n${hit}/${counted} שאלות מצאו את העמוד הצפוי בין 5 הראשונים`);
