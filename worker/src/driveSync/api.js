// What the principal's sync screen can ask for. Every change here is checked by the caller to come from a manager.
import { emptyAttendanceState } from './attendancePlan.js';
import { KINDS, dataPaths, israelToday, normalizeConfig, paths, syncSchool } from './run.js';
import { spreadsheetId } from './sheetsApi.js';

const EMPTY_STATE = { attendance: emptyAttendanceState(), gantt: { items: {} }, grades: {} };
const parse = value => { try { return JSON.parse(value); } catch { return null; } };

export async function syncStatus({ store, sheets, schoolId, account }) {
  const [saved, status, ...reports] = await Promise.all([store.get(paths.config(schoolId)), store.get(paths.status(schoolId)), ...KINDS.map(kind => store.get(paths.report(schoolId, kind)))]);
  const config = normalizeConfig(saved || {});
  const parts = await Promise.all(KINDS.map(async (kind, index) => {
    const part = config[kind];
    const { mark: _mark, ...state } = status?.[kind] || {};
    const opened = part.sheetId ? await sheets.info(part.sheetId).then(info => ({ title: info.title, tabs: info.tabs.filter(tab => !tab.hidden).map(tab => tab.title) })).catch(error => ({ error: error.message })) : null;
    return [kind, { ...part, state, file: opened, report: parse(reports[index]?.json) }];
  }));
  const classes = (await dataPaths(store, schoolId)).classes.filter(item => item.status !== 'archived').map(item => ({ id: item.id, name: item.name || '' }));
  return { account, classes, ...Object.fromEntries(parts) };
}

export async function saveSync({ store, sheets, schoolId, body, now = Date.now() }) {
  const kind = KINDS.includes(body.kind) ? body.kind : '';
  if (!kind) throw new Error('invalid-argument');
  const [saved, status] = await Promise.all([store.get(paths.config(schoolId)), store.get(paths.status(schoolId))]);
  const config = normalizeConfig(saved || {});
  const before = config[kind];
  const next = { ...before };
  const writes = [];
  // What is connected changes only while the sync is stopped, and then needs a new trial run.
  const rewired = ['sheet', 'tab', 'classes', 'tabs'].some(key => body[key] !== undefined);
  if (rewired && before.mode === 'on') throw new Error('stop-first');
  if (body.sheet !== undefined) {
    next.sheetId = body.sheet ? spreadsheetId(body.sheet) : '';
    if (body.sheet && !next.sheetId) throw new Error('sheet-link-invalid');
  }
  if (body.tab !== undefined) next.tab = String(body.tab).slice(0, 120);
  for (const key of ['classes', 'answers', 'tabs']) if (body[key] && typeof body[key] === 'object' && !Array.isArray(body[key])) next[key] = { ...before[key], ...body[key] };
  if (body.allowClear === true) next.allowClear = true;
  if (next.sheetId && !next.tab && kind !== 'grades') {
    const info = await sheets.info(next.sheetId);
    const open = info.tabs.filter(tab => !tab.hidden);
    next.tab = (open.find(tab => kind === 'attendance' && /מעקב/u.test(tab.title)) || open[0])?.title || '';
  }
  // Another file or tab: nothing that was agreed about the old one holds, and it starts from "off".
  const moved = next.sheetId !== before.sheetId || (next.tab !== before.tab && before.tab);
  if (moved) {
    next.mode = 'off';
    writes.push(store.write(paths.state(schoolId, kind), { json: JSON.stringify(EMPTY_STATE[kind]) }), store.write(paths.status(schoolId), { [kind]: {} }, { merge: true }));
  }
  else if ((rewired || body.answers) && before.mode !== 'on' && status?.[kind]?.previewAt) writes.push(store.write(paths.status(schoolId), { [kind]: { ...status[kind], previewAt: '' } }, { merge: true }));
  if (['off', 'preview', 'on'].includes(body.mode)) {
    if (body.mode !== 'off' && !next.sheetId) throw new Error('sheet-link-invalid');
    if (body.mode === 'on' && before.mode !== 'on') {
      // The trial run and its report come first, and the tab is copied inside the file before anything is written to it.
      if (moved || rewired || body.answers || !status?.[kind]?.previewAt || status[kind].error) throw new Error('preview-first');
      const info = await sheets.info(next.sheetId);
      const names = kind === 'grades' ? Object.values(next.tabs) : [next.tab];
      const tabs = info.tabs.filter(tab => names.includes(tab.title));
      if (!tabs.length) throw new Error('sheet-tab-missing');
      const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(now)).replace(/:/gu, '.');
      const answer = await sheets.change(next.sheetId, tabs.map(tab => ({ duplicateSheet: { sourceSheetId: tab.id, insertSheetIndex: info.tabs.length, newSheetName: `גיבוי זוקי ${tab.title.slice(0, 60)} ${israelToday(now)} ${time}` } })));
      await sheets.change(next.sheetId, (answer?.replies || []).map(item => item.duplicateSheet?.properties?.sheetId).filter(Boolean).map(sheetId => ({ updateSheetProperties: { properties: { sheetId, hidden: true }, fields: 'hidden' } })));
    }
    next.mode = body.mode;
  }
  writes.push(store.write(paths.config(schoolId), { [kind]: next }, { merge: true, stamps: ['updatedAt'] }));
  await store.commit(writes);
  return next;
}

export const runNow = ({ store, sheets, schoolId, kind, now = Date.now() }) => syncSchool({ store, sheets, schoolId, now, trigger: 'manual', only: KINDS.includes(kind) ? kind : '' });

// Someone saved something in the app. `structure` also re-reads classes and legends.
export async function pingSync({ store, sheets, schoolId, structure = false, now = Date.now() }) {
  const config = normalizeConfig(await store.get(paths.config(schoolId)) || {});
  if (!KINDS.some(kind => config[kind].mode === 'on')) return { ran: [] };
  await store.commit([store.write(paths.status(schoolId), { pingAt: now, ...(structure ? { freshAt: now } : {}) }, { merge: true })]);
  return syncSchool({ store, sheets, schoolId, trigger: 'app', now });
}
