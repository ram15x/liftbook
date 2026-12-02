// Pure sync logic (no network, no DOM) so it can be unit-tested.
//
// Model: every record is (kind, id, data). We keep, per record, the hash of the version last known to be
// identical on the server (`synced`) and the time we first noticed a local change (`pendingT`).
//   local hash != synced hash  -> there is a local change waiting to be pushed
//   record gone locally but in `synced` -> a local delete waiting to be pushed (as a tombstone)
// Conflicts (changed on both sides) are resolved per record, last writer wins, by comparing the server's
// updated_at with the time the local change was noticed. Device clocks can disagree; that is the accepted risk.

export const SYNC_COLLECTIONS = ['sessions', 'exercises', 'templates', 'meals', 'weights', 'foods'];
export const SYNC_KV = ['settings', 'profile', 'gyms', 'schedule']; // not: ai (keys), gymId and activeId (per device)

export function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
export function hash(v) { // FNV-1a 32 bit over the canonical JSON, plus length, to make accidental collisions very unlikely
  const s = typeof v === 'string' ? v : canon(v);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0') + s.length.toString(16);
}
export const keyOf = (kind, id) => `${kind}/${id}`;
export const splitKey = (k) => { const i = k.indexOf('/'); return [k.slice(0, i), k.slice(i + 1)]; };

// All syncable local records as Map(key -> {kind, id, data, h}). seedHashes: Map(exerciseId -> hash) of the built-in
// library; an exercise identical to its built-in is not synced (every device already has it).
export function localRecords(S, seedHashes = new Map()) {
  const out = new Map();
  for (const kind of SYNC_COLLECTIONS) {
    for (const data of S[kind] || []) {
      if (!data || typeof data.id !== 'string' || !data.id) continue;
      const h = hash(data);
      if (kind === 'exercises' && seedHashes.get(data.id) === h) continue;
      out.set(keyOf(kind, data.id), { kind, id: data.id, data, h });
    }
  }
  for (const id of SYNC_KV) if (S[id] !== undefined) out.set(keyOf('kv', id), { kind: 'kv', id, data: S[id], h: hash(S[id]) });
  return out;
}

// What needs pushing. Records the server knows (synced) but we no longer have become tombstones.
export function planPush(local, meta, now) {
  const upserts = [], deletes = [], pendingT = { ...meta.pendingT };
  for (const [key, r] of local) {
    if (meta.synced[key] === r.h) { delete pendingT[key]; continue; }
    if (pendingT[key] === undefined) pendingT[key] = now;
    upserts.push(r);
  }
  for (const key of Object.keys(meta.synced)) {
    if (local.has(key)) continue;
    if (pendingT[key] === undefined) pendingT[key] = now;
    const [kind, id] = splitKey(key); deletes.push({ kind, id });
  }
  return { upserts, deletes, pendingT };
}

// Decide what to do with rows pulled from the server. Returns {apply:[{kind,id,data|null}], keep:[key], synced, pendingT}.
// apply -> change local; keep -> local wins and will be pushed.
export function planPull(rows, local, meta) {
  const apply = [], synced = { ...meta.synced }, pendingT = { ...meta.pendingT };
  for (const row of rows) {
    const key = keyOf(row.kind, row.id), L = local.get(key), localH = L?.h, sH = meta.synced[key];
    const localChanged = localH !== sH;           // includes "created here" and "deleted here"
    const remoteT = Date.parse(row.updated_at) || 0;
    if (row.deleted || row.data == null) {
      if (!L) { delete synced[key]; delete pendingT[key]; continue; }          // already gone here
      if (!localChanged || remoteT > (pendingT[key] ?? 0)) { apply.push({ kind: row.kind, id: row.id, data: null }); delete synced[key]; delete pendingT[key]; }
      continue;                                                              // else: our edit is newer, it will be pushed back
    }
    const remoteH = hash(row.data);
    if (localH === remoteH) { synced[key] = remoteH; delete pendingT[key]; continue; }
    if (remoteH === sH) continue;                  // the server row is just what we already had (re-read via the cursor overlap): any difference is our own unpushed edit
    if (!localChanged || remoteT > (pendingT[key] ?? 0)) { apply.push({ kind: row.kind, id: row.id, data: row.data }); synced[key] = remoteH; delete pendingT[key]; }
  }
  return { apply, synced, pendingT };
}

// Apply decided changes to a copy of the state (not sanitised; the caller runs it through merge()).
export function applyOps(S, ops) {
  const out = { ...S };
  for (const k of SYNC_COLLECTIONS) out[k] = [...(S[k] || [])];
  for (const op of ops) {
    if (op.kind === 'kv') { if (SYNC_KV.includes(op.id)) { if (op.data === null) delete out[op.id]; else out[op.id] = op.data; } continue; }
    if (!SYNC_COLLECTIONS.includes(op.kind)) continue;
    const i = out[op.kind].findIndex((r) => r.id === op.id);
    if (op.data === null) { if (i >= 0) out[op.kind].splice(i, 1); }
    else if (i >= 0) out[op.kind][i] = op.data; else out[op.kind].push(op.data);
  }
  return out;
}

// After applying remote changes and sanitising, trust the sanitised local version as "synced" so it is not echoed back.
export function settleApplied(ops, local, synced, pendingT) {
  for (const op of ops) {
    const key = keyOf(op.kind, op.id), L = local.get(key);
    if (L) { synced[key] = L.h; delete pendingT[key]; } else { delete synced[key]; delete pendingT[key]; }
  }
}

// First sync on a device: kv records that still hold the app's defaults must not overwrite the account's real ones.
export function pristineKv(local, blankKv, pendingT) {
  for (const id of SYNC_KV) {
    const key = keyOf('kv', id), L = local.get(key);
    if (L && blankKv[id] !== undefined && L.h === hash(blankKv[id])) pendingT[key] = 0;
  }
  return pendingT;
}

export const emptyMeta = (userId = null) => ({ userId, synced: {}, pendingT: {}, cursor: null, last: null });
export const pendingCount = (local, meta) => planPush(local, meta, 0).upserts.length + planPush(local, meta, 0).deletes.length;

export const validUsername = (u) => /^[a-z0-9_]{3,20}$/.test(u);
export const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
