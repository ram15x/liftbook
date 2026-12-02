// IndexedDB storage: one object store per collection (records keyed by id), plus a key-value store
// for settings/profile/etc. Personal scale (hundreds of sessions), so a save rewrites every store in one
// transaction. That is atomic, simple, and fast enough; the cost is it would not suit tens of thousands of rows.

const NAME = 'liftbook';
const VERSION = 1;
export const COLLECTIONS = ['sessions', 'exercises', 'templates', 'meals', 'weights', 'foods'];
export const KV_KEYS = ['settings', 'schedule', 'activeId', 'profile', 'plan', 'ai', 'v', 'gyms', 'gymId', 'seedV'];

export function open() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const c of COLLECTIONS) db.createObjectStore(c, { keyPath: 'id' });
      db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database blocked by another tab'));
  });
}

const wrap = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// Returns { collections..., kv: {key: value} }.
export async function loadAll(db) {
  const tx = db.transaction([...COLLECTIONS, 'kv'], 'readonly');
  const out = {};
  for (const c of COLLECTIONS) out[c] = await wrap(tx.objectStore(c).getAll());
  const kv = tx.objectStore('kv');
  const keys = await wrap(kv.getAllKeys());
  const vals = await wrap(kv.getAll());
  out.kv = Object.fromEntries(keys.map((k, i) => [k, vals[i]]));
  return out;
}

// state: { sessions: [...], ..., settings, schedule, ... }. Atomic: all or nothing.
export function saveAll(db, state) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...COLLECTIONS, 'kv'], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Save aborted'));
    for (const c of COLLECTIONS) {
      const st = tx.objectStore(c);
      st.clear();
      for (const rec of state[c] || []) st.put(rec);
    }
    const kv = tx.objectStore('kv');
    kv.clear();
    for (const k of KV_KEYS) if (state[k] !== undefined) kv.put(state[k], k);
  });
}
