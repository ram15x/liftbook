import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.js';

const ex = [
  { id: 'bench', name: 'Bench', primary: 'Chest', secondary: ['Triceps'], needs: [] },
  { id: 'row', name: 'Row', primary: 'Back', secondary: ['Biceps'], needs: [] },
];
const sess = (date, exId, sets) => ({ id: date + exId, date, done: true, entries: [{ id: 'e' + date, exId, sets }] });
const w = (n) => Array.from({ length: n }, () => ({ w: 60, r: 8, warm: false }));

test('normExercise accepts a good machine and sanitises it', () => {
  const r = C.normExercise({ name: '<b>Hammer Iso Row</b>', primary: 'back', secondary: ['BICEPS', 'Back', 'Nope', 'biceps'], equipment: 'seatedrow', note: 'x' }, ['seatedrow']);
  assert.deepEqual([r.name, r.primary, r.secondary, r.needs], ['bHammer Iso Row/b', 'Back', ['Biceps'], ['seatedrow']]);
});
test('normExercise rejects unknown, junk and bad muscle', () => {
  assert.equal(C.normExercise({ unknown: true, name: 'x', primary: 'Back' }), null);
  assert.equal(C.normExercise({ name: 'Thing', primary: 'Wings' }), null);
  assert.equal(C.normExercise(null), null);
  assert.equal(C.normExercise({ name: '', primary: 'Back' }), null);
  assert.deepEqual(C.normExercise({ name: 'A', primary: 'Back', equipment: 'rocket' }, ['cable']).needs, []);
});
test('muscleStatus: recent, stale and never-trained muscles', () => {
  const today = '2026-12-02'; // Wednesday
  const s = [sess('2026-12-01', 'bench', w(4)), sess('2026-11-10', 'row', w(3)), sess('2026-11-18', 'bench', w(6))];
  const m = Object.fromEntries(C.muscleStatus(s, ex, today).map((x) => [x.muscle, x]));
  assert.equal(m.Chest.daysSince, 1);
  assert.ok(m.Chest.flags.some((f) => /recovering/.test(f)));
  assert.equal(m.Chest.thisWeekSets, 4);
  assert.equal(m.Back.daysSince, 22);
  assert.ok(m.Back.flags.some((f) => /22 days/.test(f)));
  assert.equal(m.Calves.daysSince, null);
  assert.ok(m.Calves.flags.includes('never logged'));
});
test('muscleStatus averages the 4 previous full weeks, not the current one', () => {
  const today = '2026-12-02';
  const s = [sess('2026-11-25', 'bench', w(8)), sess('2026-11-18', 'bench', w(4)), sess('2026-12-01', 'bench', w(10))];
  const chest = C.muscleStatus(s, ex, today).find((x) => x.muscle === 'Chest');
  assert.equal(chest.avgWeeklySets4w, 3); // (8+4)/4
  assert.equal(chest.thisWeekSets, 10);
});
test('coachFacts has no NaN and survives empty data', () => {
  const f = C.coachFacts({ sessions: [], exercises: ex, meals: [], weights: [], profile: { goal: 'maintain', sex: 'm', age: '', cm: '', kg: '' }, today: '2026-12-02' });
  assert.equal(f.targets, null);
  assert.equal(f.muscles.length, C.MUSCLES.length);
  assert.ok(!JSON.stringify(f).includes('NaN'));
});
test('coachFacts reports top lifts and recent sessions', () => {
  const f = C.coachFacts({ sessions: [sess('2026-12-01', 'bench', w(3))], exercises: ex, meals: [], weights: [], profile: { goal: 'bulk', sex: 'm', age: 22, cm: 175, kg: 72, activity: 'light' }, today: '2026-12-02' });
  assert.equal(f.topLifts[0].name, 'Bench');
  assert.equal(f.recentSessions[0].exercises[0].workingSets, 3);
  assert.ok(f.targets.kcal > 1500);
});
