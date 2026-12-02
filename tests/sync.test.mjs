import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from '../sync-core.js';

const meta = (o = {}) => ({ ...Y.emptyMeta('u1'), ...o });
const sess = (id, name = 'W') => ({ id, date: '2026-12-01', gymId: 'g1', name, done: true, entries: [] });
const S0 = () => ({ sessions: [sess('a')], exercises: [{ id: 'bench', name: 'Bench', primary: 'Chest', secondary: [], needs: [] }, { id: 'mine', name: 'Mine', primary: 'Back', secondary: [], needs: [] }], meals: [], weights: [], templates: [], foods: [], settings: { unit: 'kg' }, profile: { goal: 'bulk' }, gyms: [{ id: 'g1' }], schedule: [null], ai: { key: 'SECRET' }, gymId: 'g1', activeId: null });
const seeds = () => new Map([['bench', Y.hash(S0().exercises[0])]]);
const row = (kind, id, data, updated_at = '2026-12-02T10:00:00Z', deleted = false) => ({ kind, id, data, deleted, updated_at });

test('hash and canon ignore key order and undefined', () => {
  assert.equal(Y.hash({ a: 1, b: [1, { c: 2, d: 3 }] }), Y.hash({ b: [1, { d: 3, c: 2 }], a: 1, z: undefined }));
  assert.notEqual(Y.hash({ a: 1 }), Y.hash({ a: 2 }));
  assert.notEqual(Y.hash([1, 2]), Y.hash([2, 1]));
});
test('localRecords: skips built-in exercises, keys and ai/gymId/activeId, includes kv', () => {
  const L = Y.localRecords(S0(), seeds());
  assert.ok(!L.has('exercises/bench') && L.has('exercises/mine') && L.has('sessions/a'));
  assert.ok(L.has('kv/settings') && L.has('kv/profile') && L.has('kv/gyms'));
  assert.ok(![...L.keys()].some((k) => /ai|gymId|activeId/.test(k)));
  assert.ok(!JSON.stringify([...L.values()]).includes('SECRET'), 'API keys must never be synced');
  const edited = S0(); edited.exercises[0].name = 'My bench';
  assert.ok(Y.localRecords(edited, seeds()).has('exercises/bench'), 'an edited built-in is synced');
});
test('planPush: new, unchanged, edited, deleted', () => {
  const L = Y.localRecords(S0(), seeds());
  let p = Y.planPush(L, meta(), 100);
  assert.equal(p.upserts.length, L.size); assert.equal(p.deletes.length, 0);
  assert.equal(p.pendingT['sessions/a'], 100);
  const synced = Object.fromEntries([...L].map(([k, r]) => [k, r.h]));
  p = Y.planPush(L, meta({ synced }), 200);
  assert.equal(p.upserts.length, 0);
  const S = S0(); S.sessions[0].name = 'Changed'; S.sessions.push(sess('b'));
  p = Y.planPush(Y.localRecords(S, seeds()), meta({ synced }), 300);
  assert.deepEqual(p.upserts.map((r) => r.id).sort(), ['a', 'b']);
  const S2 = S0(); S2.sessions = [];
  p = Y.planPush(Y.localRecords(S2, seeds()), meta({ synced }), 400);
  assert.deepEqual(p.deletes, [{ kind: 'sessions', id: 'a' }]);
  assert.equal(p.pendingT['sessions/a'], 400);
});
test('planPush keeps the first time a change was noticed', () => {
  const L = Y.localRecords(S0(), seeds());
  const p1 = Y.planPush(L, meta(), 100);
  const p2 = Y.planPush(L, meta({ pendingT: p1.pendingT }), 999);
  assert.equal(p2.pendingT['sessions/a'], 100);
});
test('planPull: remote-only row is applied; identical row just marks synced', () => {
  const L = Y.localRecords(S0(), seeds());
  const r = Y.planPull([row('sessions', 'z', sess('z', 'Remote')), row('sessions', 'a', S0().sessions[0])], L, meta());
  assert.deepEqual(r.apply.map((o) => o.id), ['z']);
  assert.equal(r.synced['sessions/a'], L.get('sessions/a').h);
});
test('planPull: remote edit wins when local is unchanged', () => {
  const L = Y.localRecords(S0(), seeds());
  const synced = { 'sessions/a': L.get('sessions/a').h };
  const r = Y.planPull([row('sessions', 'a', sess('a', 'Remote edit'))], L, meta({ synced }));
  assert.equal(r.apply[0].data.name, 'Remote edit');
});
test('conflict: later writer wins, per record', () => {
  const S = S0(); S.sessions[0].name = 'Local edit';
  const L = Y.localRecords(S, seeds());
  const synced = { 'sessions/a': Y.hash(sess('a', 'Original')) };
  const remote = [row('sessions', 'a', sess('a', 'Remote edit'), '2026-12-02T10:00:00Z')];
  const t = Date.parse('2026-12-02T10:00:00Z');
  assert.equal(Y.planPull(remote, L, meta({ synced, pendingT: { 'sessions/a': t + 5000 } })).apply.length, 0, 'local newer: keep local');
  assert.equal(Y.planPull(remote, L, meta({ synced, pendingT: { 'sessions/a': t - 5000 } })).apply.length, 1, 'remote newer: take remote');
});
test('remote tombstone deletes local unless we edited later', () => {
  const L = Y.localRecords(S0(), seeds());
  const synced = { 'sessions/a': L.get('sessions/a').h };
  const tomb = [row('sessions', 'a', null, '2026-12-02T10:00:00Z', true)];
  assert.deepEqual(Y.planPull(tomb, L, meta({ synced })).apply, [{ kind: 'sessions', id: 'a', data: null }]);
  const S = S0(); S.sessions[0].name = 'Edited after';
  const L2 = Y.localRecords(S, seeds());
  assert.equal(Y.planPull(tomb, L2, meta({ synced, pendingT: { 'sessions/a': Date.parse('2026-12-02T11:00:00Z') } })).apply.length, 0);
});
test('local delete vs remote edit: later one wins', () => {
  const S = S0(); S.sessions = [];
  const L = Y.localRecords(S, seeds());
  const synced = { 'sessions/a': Y.hash(sess('a')) };
  const remote = [row('sessions', 'a', sess('a', 'Remote'), '2026-12-02T10:00:00Z')];
  assert.equal(Y.planPull(remote, L, meta({ synced, pendingT: { 'sessions/a': Date.parse('2026-12-02T09:00:00Z') } })).apply.length, 1, 'remote edit is newer than my delete');
  assert.equal(Y.planPull(remote, L, meta({ synced, pendingT: { 'sessions/a': Date.parse('2026-12-02T11:00:00Z') } })).apply.length, 0, 'my delete is newer');
});
test('applyOps adds, replaces, removes, and refuses unknown kinds', () => {
  const out = Y.applyOps(S0(), [{ kind: 'sessions', id: 'n', data: sess('n') }, { kind: 'sessions', id: 'a', data: sess('a', 'New') }, { kind: 'exercises', id: 'mine', data: null }, { kind: 'kv', id: 'profile', data: { goal: 'cut' } }, { kind: 'kv', id: 'ai', data: { key: 'evil' } }, { kind: 'hax', id: 'x', data: {} }]);
  assert.deepEqual(out.sessions.map((s) => s.name), ['New', 'W']);
  assert.ok(!out.exercises.some((e) => e.id === 'mine'));
  assert.equal(out.profile.goal, 'cut'); assert.equal(out.ai.key, 'SECRET', 'a remote row can never overwrite API keys');
  assert.equal(S0().sessions.length, 1, 'input not mutated');
});
test('settleApplied trusts the sanitised local version (no echo loop)', () => {
  const S = S0(); S.sessions[0].name = 'Sanitised';
  const L = Y.localRecords(S, seeds()); const synced = { 'sessions/a': 'old' }, pendingT = {};
  Y.settleApplied([{ kind: 'sessions', id: 'a', data: {} }, { kind: 'sessions', id: 'gone', data: null }], L, synced, pendingT);
  assert.equal(synced['sessions/a'], L.get('sessions/a').h); assert.ok(!('sessions/gone' in synced));
  assert.equal(Y.planPush(L, { synced, pendingT: {} }, 1).upserts.filter((r) => r.id === 'a').length, 0);
});
test('first sync on a fresh device: default settings must not overwrite the account\'s', () => {
  const blankKv = { settings: { unit: 'kg' }, profile: { goal: 'bulk' }, gyms: [{ id: 'g1' }], schedule: [null] };
  const L = Y.localRecords(S0(), seeds());
  const pendingT = Y.pristineKv(L, blankKv, {});
  const remote = [row('kv', 'profile', { goal: 'cut', age: 22 }, '2026-12-02T10:00:00Z')];
  const r = Y.planPull(remote, L, meta({ pendingT }));
  assert.equal(r.apply[0].data.goal, 'cut');
  const S = S0(); S.profile = { goal: 'maintain' };  // customised: not pristine
  const L2 = Y.localRecords(S, seeds());
  assert.equal(Y.planPull(remote, L2, meta({ pendingT: Y.pristineKv(L2, blankKv, { 'kv/profile': Date.now() }) })).apply.length, 0, 'user-customised local value is kept');
});
test('username and email validation', () => {
  for (const u of ['ram_15', 'abc', 'a'.repeat(20)]) assert.ok(Y.validUsername(u), u);
  for (const u of ['ab', 'a'.repeat(21), 'Ram', 'a b', 'a@b', '']) assert.ok(!Y.validUsername(u), u);
  assert.ok(Y.validEmail('a@b.co')); assert.ok(!Y.validEmail('a@b')); assert.ok(!Y.validEmail('a b@c.com'));
});

test('regression: an unpushed local edit survives a pull that re-reads the unchanged server row (cursor overlap)', () => {
  const old = sess('a', 'Old'), edited = sess('a', 'Edited');
  const m = meta({ synced: { 'sessions/a': Y.hash(old) } });
  const local = new Map([['sessions/a', { kind: 'sessions', id: 'a', data: edited, h: Y.hash(edited) }]]);
  const plan = Y.planPull([{ kind: 'sessions', id: 'a', data: old, deleted: false, updated_at: new Date().toISOString() }], local, m);
  assert.equal(plan.apply.length, 0);
  const gone = Y.planPull([{ kind: 'sessions', id: 'a', data: old, deleted: false, updated_at: new Date().toISOString() }], new Map(), m);
  assert.equal(gone.apply.length, 0, 'a local delete is not undone either');
});
