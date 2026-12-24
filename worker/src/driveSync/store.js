// Firestore for the sync, with the Worker's own credentials. Unlike the helpers in index.js every failure throws:
// a list that came back short would look like deletions.
export function createStore({ projectId, token, firestoreValue, plainValue }) {
  const root = `projects/${projectId}/databases/(default)/documents`;
  const base = 'https://firestore.googleapis.com/v1/';
  const call = async (path, payload) => {
    const response = await fetch(`${base}${path}`, {
      method: payload ? 'POST' : 'GET', headers: { authorization: `Bearer ${await token()}`, ...(payload ? { 'content-type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    if (response.status === 404 && !payload) return null;
    if (!response.ok) { console.error('drive-sync-firestore', response.status); throw new Error(response.status === 409 || response.status === 400 ? 'sync-write-conflict' : 'sync-store-failed'); }
    return response.json();
  };
  const row = document => ({ id: document.name.split('/').pop(), ...Object.fromEntries(Object.entries(document.fields || {}).map(([key, value]) => [key, plainValue(value)])), _updateTime: document.updateTime });
  const encode = fields => Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, firestoreValue(value)]));
  const split = path => { const at = path.lastIndexOf('/'); return at < 0 ? { parent: root, collectionId: path } : { parent: `${root}/${path.slice(0, at)}`, collectionId: path.slice(at + 1) }; };
  return {
    async get(path) { const document = await call(`${root}/${path}`); return document ? row(document) : null; },
    // filters: [[field, op, value]]; a Date value is compared as a timestamp.
    async query(path, filters = []) {
      const { parent, collectionId } = split(path);
      const where = filters.map(([field, op, value]) => ({ fieldFilter: { field: { fieldPath: field }, op, value: value instanceof Date ? { timestampValue: value.toISOString() } : firestoreValue(value) } }));
      const body = await call(`${parent}:runQuery`, { structuredQuery: { from: [{ collectionId }], ...(where.length ? { where: where.length === 1 ? where[0] : { compositeFilter: { op: 'AND', filters: where } } } : {}) } });
      return body.filter(item => item.document).map(item => row(item.document));
    },
    async many(paths) {
      const found = new Map();
      for (let index = 0; index < paths.length; index += 300) {
        const body = await call(`${root}:batchGet`, { documents: paths.slice(index, index + 300).map(path => `${root}/${path}`) });
        for (const item of body) if (item.found) found.set(item.found.name.slice(root.length + 1), row(item.found));
      }
      return found;
    },
    async commit(writes) {
      for (let index = 0; index < writes.length; index += 400) await call(`${root}:commit`, { writes: writes.slice(index, index + 400) });
    },
    // The whole document, or only the given fields when `merge` is set. `stamps` get the server's time.
    write(path, fields, { merge = false, stamps = [], expect } = {}) {
      return {
        update: { name: `${root}/${path}`, fields: encode(fields) },
        ...(merge ? { updateMask: { fieldPaths: Object.keys(fields) } } : {}),
        ...(stamps.length ? { updateTransforms: stamps.map(fieldPath => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })) } : {}),
        ...(expect === undefined ? {} : { currentDocument: expect ? { updateTime: expect } : { exists: false } }),
      };
    },
  };
}
