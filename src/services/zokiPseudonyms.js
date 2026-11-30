// Pupils' names never leave the browser. Before a message goes to Zoki's model every known pupil name in it
// is replaced by a stand-in (תלמיד#3); the answer comes back with stand-ins and the names are put back here.
// The table lives in this tab's memory only.
const tables = new Map();

function tableFor(schoolId) {
  if (!tables.has(schoolId)) tables.set(schoolId, { byName: new Map(), byToken: new Map() });
  return tables.get(schoolId);
}

const clean = name => String(name || '').replace(/\s+/gu, ' ').trim();
const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
// The model sometimes shortens a stand-in to "#3" or writes "תלמיד #3"; all three forms are put back.
const TOKEN = /(?:תלמיד\s*)?#(\d+)/gu;

export function createVeil(schoolId, names = []) {
  const table = tableFor(schoolId);
  const add = raw => {
    const name = clean(raw);
    if (name.length < 3 || table.byName.has(name)) return;
    const token = `תלמיד#${table.byName.size + 1}`;
    table.byName.set(name, token);
    table.byToken.set(token, name);
  };
  names.forEach(add);
  // Longest names first, so "נועה בן דוד" is not cut by "נועה בן".
  const pattern = () => {
    const all = [...table.byName.keys()].sort((a, b) => b.length - a.length);
    return all.length ? new RegExp(all.map(name => escapeRegex(name).replace(/ /gu, '\\s+')).join('|'), 'gu') : null;
  };
  return {
    add,
    tokenOf: name => table.byName.get(clean(name)) || '',
    nameOf: token => table.byToken.get(token) || '',
    hide(text) {
      const rule = pattern();
      const hidden = rule ? String(text ?? '').replace(rule, match => table.byName.get(clean(match)) || match) : String(text ?? '');
      // Identity and phone numbers have no place in a question to the model.
      return hidden.replace(/(?<![\d#])\d{7,10}(?!\d)/gu, '[מספר]');
    },
    show: text => String(text ?? '').replace(TOKEN, (match, number) => table.byToken.get(`תלמיד#${number}`) || match),
    // Tool input from the model may carry a stand-in where a name is expected.
    showInput(input = {}) {
      return Object.fromEntries(Object.entries(input).map(([key, value]) => [key,
        typeof value === 'string' ? this.show(value) : Array.isArray(value) ? value.map(item => (typeof item === 'string' ? this.show(item) : item)) : value]));
    },
  };
}

export const forgetVeil = schoolId => tables.delete(schoolId);
