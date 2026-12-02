import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.js';

const ex = [{ id: 'bench', name: 'Bench', primary: 'Chest' }, { id: 'row', name: 'Row', primary: 'Back' }];
const sess = [
  { id: 'a', date: '2025-03-03', entries: [{ exId: 'bench', sets: [{ w: '60', r: '10', warm: false }, { w: '40', r: '10', warm: true }, { w: '60', r: '8', warm: false }] }] }, // Mon
  { id: 'b', date: '2025-03-05', entries: [{ exId: 'row', sets: [{ w: '50', r: '10', warm: false }] }, { exId: 'bench', sets: [{ w: '62.5', r: '5', warm: false }] }] },   // Wed
  { id: 'c', date: '2025-03-12', entries: [{ exId: 'bench', sets: [{ w: '65', r: '5', warm: false }] }] },                                                              // next week
  { id: 'd', date: '2025-04-01', entries: [{ exId: 'bench', sets: [{ w: '70', r: '5', warm: false }] }] },
];
const meals = [{ date: '2025-03-03', kcal: 600, p: 40, c: 60, f: 20 }, { date: '2025-03-03', kcal: 400, p: 20, c: 50, f: 10 }, { date: '2025-03-05', kcal: 1000, p: 60, c: 100, f: 30 }];
const weights = [{ date: '2025-03-03', kg: 72 }, { date: '2025-03-05', kg: 71.5 }];

test('periodRange for each period', () => {
  assert.deepEqual(C.periodRange('day', '2025-03-05'), ['2025-03-05', '2025-03-05']);
  assert.deepEqual(C.periodRange('week', '2025-03-05'), ['2025-03-03', '2025-03-09']);
  assert.deepEqual(C.periodRange('month', '2025-02-10'), ['2025-02-01', '2025-02-28']);
  assert.deepEqual(C.periodRange('month', '2024-02-10'), ['2024-02-01', '2024-02-29']);
  assert.deepEqual(C.periodRange('year', '2025-03-05'), ['2025-01-01', '2025-12-31']);
});

test('shiftAnchor moves by period and crosses month and year edges', () => {
  assert.equal(C.shiftAnchor('day', '2025-03-01', -1), '2025-02-28');
  assert.equal(C.shiftAnchor('week', '2025-03-05', 1), '2025-03-12');
  assert.equal(C.shiftAnchor('month', '2025-01-31', -1), '2024-12-01');
  assert.equal(C.shiftAnchor('month', '2025-12-15', 1), '2026-01-01');
  assert.equal(C.shiftAnchor('year', '2025-03-05', -1), '2024-03-05');
});

test('week totals count working sets only (warm-ups excluded), with volume and reps', () => {
  const t = C.totals(sess, meals, weights, ex, 'week', '2025-03-05');
  assert.equal(t.sessions, 2); assert.equal(t.days, 2);
  assert.equal(t.sets, 4);              // 60x10, 60x8, 50x10, 62.5x5 (the 40kg warm-up is excluded)
  assert.equal(t.reps, 33);
  assert.equal(t.volume, 600 + 480 + 500 + 313); // 62.5*5 = 312.5 rounds up with the total: 1892.5 -> 1893
  assert.equal(t.byMuscle.Chest, 3); assert.equal(t.byMuscle.Back, 1);
  assert.equal(t.exercises, 3);
});

test('week breakdown has all 7 days, rest days are zero', () => {
  const t = C.totals(sess, meals, weights, ex, 'week', '2025-03-05');
  assert.equal(t.breakdown.length, 7);
  assert.deepEqual(t.breakdown.map((d) => d.sets), [2, 0, 2, 0, 0, 0, 0]);
});

test('day totals list exercises; month and year aggregate', () => {
  const d = C.totals(sess, meals, weights, ex, 'day', '2025-03-05');
  assert.equal(d.sets, 2); assert.deepEqual(d.breakdown.map((x) => x.key).sort(), ['Bench', 'Row']);
  const m = C.totals(sess, meals, weights, ex, 'month', '2025-03-20');
  assert.equal(m.sessions, 3); assert.equal(m.days, 3);
  const y = C.totals(sess, meals, weights, ex, 'year', '2025-06-01');
  assert.equal(y.sessions, 4); assert.deepEqual(y.breakdown.map((x) => x.key), ['2025-03', '2025-04']);
});

test('food averages are per logged day; weight delta needs 2 weigh-ins', () => {
  const t = C.totals(sess, meals, weights, ex, 'week', '2025-03-05');
  assert.equal(t.food.days, 2); assert.equal(t.food.kcal, 2000); assert.equal(t.food.avgKcal, 1000); assert.equal(t.food.avgP, 60);
  assert.equal(t.weight.delta, -0.5);
  const one = C.totals(sess, meals, weights, ex, 'day', '2025-03-03');
  assert.equal(one.weight.delta, null); assert.equal(one.weight.n, 1);
});

test('empty and all-time periods do not throw or divide by zero', () => {
  const e = C.totals([], [], [], ex, 'week', '2025-03-05');
  assert.equal(e.sets, 0); assert.equal(e.food.avgKcal, 0); assert.equal(e.topLift, null);
  const a = C.totals(sess, meals, weights, ex, 'all', '2025-06-01');
  assert.equal(a.sessions, 4); assert.equal(a.start, '2025-03-03');
});

test('top lift is the best estimated 1RM, not the heaviest low-rep set by weight alone', () => {
  const t = C.totals(sess, meals, weights, ex, 'month', '2025-03-20');
  assert.equal(t.topLift.name, 'Bench');
  assert.ok(t.topLift.e1rm >= C.e1rm(65, 5));
});
