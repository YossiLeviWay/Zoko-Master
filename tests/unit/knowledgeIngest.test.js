import test from 'node:test';
import assert from 'node:assert/strict';
import { chunk, htmlToText, pageParts, passagesFor, sections } from '../../scripts/knowledge/lib.mjs';
import { libraryContext, librarySources, tokenMatches, validItems } from '../../worker/src/library.js';
import { buildClaudeRequest } from '../../worker/src/claude.js';
import { roleAgentProfile } from '../../functions/src/roleAgents.js';

const profile = roleAgentProfile('secretary');

const page = `<html><head><title>מחברת המת״ל · האתר</title></head><body><nav>תפריט</nav><main>
<h1>מחברת המת״ל</h1><h2>הגדרת התפקיד</h2><p>המת״ל מעריך ומקדם תפקודי למידה של כל תלמיד בבית הספר.</p>
<h3>תמיכה בלמידה</h3><ul><li>ליווי אישי &amp; קבוצתי</li><li>מיפוי תלמידים פעמיים בשנה לפחות</li></ul>
<h2>ועדה מלווה</h2><table><tr><th>מועד</th><th>משתתפים</th></tr><tr><td>נובמבר</td><td>מנהל, מת״ל, יועצת</td></tr></table><script>x()</script></main></body></html>`;

test('a page becomes passages that keep their heading, their table rows and their source', () => {
  const { title, main } = pageParts(page);
  assert.equal(title, 'מחברת המת״ל');
  const parts = sections(main, title);
  assert.deepEqual(parts.map(part => part.section), ['הגדרת התפקיד', 'ועדה מלווה']);
  assert.match(parts[0].text, /תמיכה בלמידה:\n- ליווי אישי & קבוצתי/u);
  assert.match(parts[1].text, /נובמבר \| מנהל, מת״ל, יועצת/u);
  assert.ok(!htmlToText(page).includes('x()') && !htmlToText(page).includes('תפריט'));
  const passages = passagesFor({ source: 'pedagogia', key: 'u', url: 'https://example.org/matal.html', title, parts });
  assert.equal(passages.length, 2);
  assert.match(passages[0].id, /^pedagogia:[0-9a-f]{16}:0$/u);
  assert.deepEqual(passagesFor({ source: 'pedagogia', key: 'u', url: 'https://example.org/matal.html', title, parts }).map(item => item.hash), passages.map(item => item.hash));
  assert.ok(validItems(passages.map(({ id, text, meta }) => ({ id, text, meta }))));
});

test('a long section is cut on line breaks and nothing is lost', () => {
  const text = Array.from({ length: 60 }, (_, index) => `סעיף ${index}: יש לוודא אישור הורים חתום לפני היציאה לפעילות.`).join('\n');
  const chunks = chunk(text, 700);
  assert.ok(chunks.length > 3 && chunks.every(item => item.length <= 950));
  for (let index = 0; index < 60; index += 1) assert.ok(chunks.some(item => item.includes(`סעיף ${index}:`)));
});

test('library passages reach the model with their source, and uploads are checked', () => {
  const passages = [
    { title: 'טיולים', section: 'מלווים', url: 'https://example.org/a', text: 'מלווה אחד לכל קבוצה.', ref: 'חוזר 1', date: '2026' },
    { title: 'טיולים', section: 'אישורים', url: 'https://example.org/a', text: 'נדרש אישור הורים.' },
  ];
  const context = libraryContext(passages);
  assert.match(context, /\[1\] טיולים · מלווים · חוזר 1 · 2026\nhttps:\/\/example\.org\/a\nמלווה אחד/u);
  assert.equal(librarySources(passages).length, 1);
  const request = buildClaudeRequest({ profile, messages: [{ role: 'user', content: 'כמה מלווים?' }], library: context });
  assert.ok(request.system.some(block => block.text.includes('קטעים מספריית הנהלים') && block.text.includes('אל תנחש')));
  assert.ok(!buildClaudeRequest({ profile, messages: [{ role: 'user', content: 'שלום' }] }).system.some(block => block.text.includes('ספריית הנהלים:')));
  assert.equal(validItems([{ id: 'a:b:0', text: 'קצר', meta: { url: 'https://x' } }]), null);
  assert.equal(validItems([{ id: 'a:b:0', text: 'טקסט ארוך מספיק לקטע בספרייה', meta: { url: 'http://x' } }]), null);
  assert.ok(tokenMatches('abc', 'abc') && !tokenMatches('abd', 'abc') && !tokenMatches('', '') && !tokenMatches('abc', undefined));
});
