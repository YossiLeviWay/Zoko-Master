import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../../worker/src/index.js';
import { guardProposals } from '../../worker/src/zokiActionTools.js';
import { prepareZokiAction } from '../../src/utils/zokiActions.js';
import { runZokiAction } from '../../src/services/zokiActionRunner.js';
import { boardSummary, whenAsked } from '../../src/utils/staffQuestions.js';
import { reportLines, statusLine } from '../../src/utils/driveSyncView.js';
import { driveSyncChanged } from '../../src/utils/driveSyncPing.js';

const str = stringValue => ({ stringValue });
const call = async (path, role, body = {}) => {
  const reached = [];
  globalThis.fetch = async input => {
    const url = String(input);
    reached.push(url);
    if (url.includes('identitytoolkit')) return Response.json({ users: [{ localId: 'u1' }] });
    if (url.endsWith('/documents/users/u1')) return Response.json({ fields: { fullName: str('דנה'), schoolId: str('s1'), role: str(role), accountStatus: str('active') } });
    return new Response('{}', { status: 404 });
  };
  const response = await worker.fetch(new Request(`https://w.example.com${path}`, { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ schoolId: 's1', ...body }) }), { FIREBASE_PROJECT_ID: 'p', FIREBASE_WEB_API_KEY: 'w', FIREBASE_CLIENT_EMAIL: 'svc', FIREBASE_PRIVATE_KEY: 'k' });
  return { status: response.status, body: await response.json(), reached };
};

test('only a manager reaches the sync settings, whatever the action', async () => {
  for (const action of ['status', 'save', 'run']) {
    const { status, body, reached } = await call('/v1/drive-sync', 'editor', { action });
    assert.equal(status, 403); assert.equal(body.error, 'permission-denied');
    assert.ok(!reached.some(url => url.includes('driveSync')));
  }
  assert.equal((await call('/v1/routines', 'editor', { action: 'board' })).status, 403);
  assert.equal((await call('/v1/routines', 'editor', { action: 'save', title: 'שאלה' })).status, 403);
});

test('Zoki can ask staff, write to the principal and edit the legend, each behind a card', async () => {
  assert.equal(prepareZokiAction({ tool: 'create_staff_question', input: { title: 'התקשרת?', every: 'day' } }, { permissions: {} }).allowed, false);
  const question = prepareZokiAction({ tool: 'create_staff_question', input: { title: 'מה מצב הכיתה?', every: 'week', weekday: 4 } }, { manager: true });
  assert.match(question.lines.join('\n'), /מיום חמישי[\s\S]*כל המחנכים/u);
  const seen = [];
  const io = {
    saveQuestion: async (school, value) => { seen.push(value); return { id: 'r1' }; }, sendToPrincipal: async (school, text) => { seen.push(text); },
    attendanceSheets: async () => [{ id: 'f1' }, { id: 'f2' }], readLegend: async (school, id) => (id === 'f1' ? [{ id: 'x', shortCode: 'ק' }] : []),
    renameLegendItem: async input => { seen.push(['rename', input.fileId, input.itemId]); }, addLegendItem: async input => { seen.push(['add', input.file.id, input.input.type]); },
  };
  const context = { schoolId: 's1', manager: true, actor: { uid: 'm-entry' } };
  assert.equal((await runZokiAction(question, context, io)).undo.fields.id, 'r1');
  await runZokiAction(prepareZokiAction({ tool: 'message_principal', input: { text: 'צריך לדבר' } }, { permissions: { 'tasks.viewOwn': true } }), context, io);
  await runZokiAction(prepareZokiAction({ tool: 'set_legend_item', input: { code: 'ק', label: 'קב״ס' } }, { manager: true }), context, io);
  assert.deepEqual(seen, [{ title: 'מה מצב הכיתה?', every: 'week', weekday: 4, contact: false, userIds: [] }, 'צריך לדבר', ['rename', 'f1', 'x'], ['add', 'f2', 'action']]);
  const message = [{ tool: 'message_principal', input: { text: 'x' } }];
  assert.equal(guardProposals('תשלח למנהל שאני מאחרת', message).length, 1);
  assert.equal(guardProposals('מה מצב הכיתה', message).length, 0);
});

test('the screens say it in one line', () => {
  const people = [{ status: 'yes' }, { status: 'no' }, { status: '' }];
  assert.equal(boardSummary({ open: true, answered: 2, people }), 'ענו 2 מתוך 3 · לא: 1');
  assert.equal(whenAsked({ every: 'week', weekday: 2 }), 'בכל יום שלישי');
  assert.equal(statusLine({ sheetId: 'x', mode: 'off', state: { previewAt: 'a' } }), 'נבדק, עוד לא פעיל');
  assert.match(reportLines({ mode: 'preview', toApp: 3, toSheet: 1 })[0], /ייכנסו לאפליקציה: 3/u);
});

test('several saves in a row tell the server once', async () => {
  globalThis.window = {};
  const sent = [];
  const deliver = value => { sent.push(value); };
  driveSyncChanged('s1', { structure: true, deliver, delay: 5 });
  driveSyncChanged('s1', { deliver, delay: 5 });
  await new Promise(resolve => { setTimeout(resolve, 30); });
  delete globalThis.window;
  assert.deepEqual(sent, [{ schoolId: 's1', structure: true }]);
});
