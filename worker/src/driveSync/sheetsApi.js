// Google Sheets REST client, signed in as the school's service account. It can reach only files shared with that account.
import { clean } from './text.js';

const BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
export const META_KEY = 'zokiStudent';

export function spreadsheetId(value) {
  const text = String(value || '').trim();
  const match = /\/d\/([\w-]{20,120})/u.exec(text) || /^([\w-]{20,120})$/u.exec(text);
  return match ? match[1] : '';
}

export function sheetsError(status, body = {}) {
  const text = JSON.stringify(body?.error || '');
  if (/SERVICE_DISABLED|has not been used in project/u.test(text)) return 'sheets-api-disabled';
  if (/not supported for this document/iu.test(text)) return 'sheet-not-native';
  if (status === 404) return 'sheet-not-found';
  if (status === 403 || status === 401) return 'sheet-no-access';
  if (status === 429) return 'sheet-busy';
  return 'sheet-failed';
}

export function createSheets(token) {
  async function call(path, payload) {
    const response = await fetch(`${BASE}/${path}`, {
      method: payload ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${await token()}`, ...(payload ? { 'content-type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(sheetsError(response.status, body));
    return body;
  }
  const quoted = tab => `'${String(tab).replace(/'/gu, "''")}'`;
  const column = index => { let text = ''; for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) text = String.fromCharCode(65 + ((value - 1) % 26)) + text; return text; };
  return {
    async info(id) {
      const body = await call(`${id}?fields=${encodeURIComponent('properties.title,sheets(properties(sheetId,title,hidden),merges)')}`);
      return { title: body.properties?.title || '', tabs: (body.sheets || []).map(item => ({ id: item.properties.sheetId, title: item.properties.title, hidden: Boolean(item.properties.hidden), merges: item.merges || [] })) };
    },
    // Formulas come back as formulas, so a calculated cell is recognised and never overwritten.
    async grid(id, tab) {
      return (await call(`${id}/values/${encodeURIComponent(quoted(tab))}?valueRenderOption=FORMULA&dateTimeRenderOption=SERIAL_NUMBER`)).values || [];
    },
    // RAW: what people typed in the app is stored as text and can never turn into a formula.
    async write(id, tab, cells) {
      if (!cells.length) return;
      await call(`${id}/values:batchUpdate`, { valueInputOption: 'RAW', data: cells.map(item => ({ range: `${quoted(tab)}!${column(item.col)}${item.row + 1}`, values: [[item.value ?? item.text]] })) });
    },
    async change(id, requests) { if (requests.length) return call(`${id}:batchUpdate`, { requests }); return null; },
    async rowMeta(id, tabId) {
      const body = await call(`${id}/developerMetadata:search`, { dataFilters: [{ developerMetadataLookup: { metadataKey: META_KEY } }] });
      const rows = {};
      const ids = {};
      for (const { developerMetadata: item } of body.matchedDeveloperMetadata || []) {
        const range = item?.location?.dimensionRange;
        if (range?.dimension !== 'ROWS' || (range.sheetId || 0) !== tabId) continue;
        rows[range.startIndex || 0] = item.metadataValue;
        (ids[range.startIndex || 0] ||= []).push(item.metadataId);
      }
      return { rows, ids };
    },
  };
}

export const rowRange = (tabId, start, count = 1) => ({ sheetId: tabId, dimension: 'ROWS', startIndex: start, endIndex: start + count });

export function metaRequests(tabId, items, ids = {}) {
  return items.flatMap(({ row, studentId }) => [
    ...(ids[row] || []).map(metadataId => ({ deleteDeveloperMetadata: { dataFilter: { developerMetadataLookup: { metadataId } } } })),
    { createDeveloperMetadata: { developerMetadata: { metadataKey: META_KEY, metadataValue: studentId, visibility: 'DOCUMENT', location: { dimensionRange: rowRange(tabId, row) } } } },
  ]);
}

const textCell = (tabId, row, col, text) => ({ updateCells: { start: { sheetId: tabId, rowIndex: row, columnIndex: col }, rows: [{ values: [{ userEnteredValue: { stringValue: text } }] }], fields: 'userEnteredValue' } });

// One kind of structural change at a time, from the end backwards, so no index moves under another.
export function structureRequests(tabId, structure) {
  const columns = structure.filter(item => item.op === 'column').sort((a, b) => b.at - a.at || a.dateKey.localeCompare(b.dateKey));
  if (columns.length) return columns.flatMap(item => [
    { insertDimension: { range: { sheetId: tabId, dimension: 'COLUMNS', startIndex: item.at, endIndex: item.at + 1 }, inheritFromBefore: false } },
    textCell(tabId, 0, item.at, item.text),
  ]);
  const move = structure.find(item => item.op === 'moveRow');
  if (move) return [{ moveDimension: { source: rowRange(tabId, move.from), destinationIndex: move.to } }];
  const rows = structure.filter(item => item.op === 'row').map(item => ({ at: item.at, text: item.text }))
    .concat(structure.filter(item => item.op === 'legendRow').map(item => ({ at: item.after + 1, text: item.text }))).sort((a, b) => b.at - a.at);
  return rows.flatMap(item => [
    { insertDimension: { range: rowRange(tabId, item.at), inheritFromBefore: true } },
    textCell(tabId, item.at, 0, item.text),
  ]);
}

export const cellMatches = (grid, item) => clean((grid[item.row] || [])[item.col]) === clean(item.expect) && (!item.name || clean((grid[item.row] || [])[0]) === clean(item.name));
