import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.js';

const base = (o = {}) => ({ v: 1, exercises: [], sessions: [], templates: [], ...o });

test('validate does not throw on null or non-object sessions', () => {
  assert.ok(C.validate(base({ sessions: [null] })));
  assert.ok(C.validate(base({ sessions: [5] })));
});

test('sanitize drops corrupt sessions, entries and sets without throwing', () => {
  const d = base({ sessions: [
    { date: '2025-02-30', entries: [] },
    { date: '2025-03-01', entries: [{ exId: 'bench', sets: [{ w: 60, r: 8 }, null, { w: 'x', r: 5 }, { w: 1e999, r: 5 }, { w: -5, r: 5 }, { r: NaN }] }, { exId: 7, sets: [] }, { exId: 'sq' }, null] },
    { date: '2025-03-02', entries: 'nope' },
    null,
  ] });
  const out = C.sanitize(d);
  assert.equal(out.sessions.length, 1);
  assert.deepEqual(out.sessions[0].entries.map((e) => e.sets.length), [1]);
  assert.ok(out.dropped >= 6);
});

test('sanitize coerces numeric strings, keeps blank weight, rejects junk meals', () => {
  const out = C.sanitize(base({
    sessions: [{ date: '2025-03-01', entries: [{ exId: 'bench', sets: [{ w: '62.5', r: '8' }, { w: '', r: 10 }] }] }],
    meals: [{ date: '2025-03-01', name: 'Rice', grams: '180', kcal: 234, p: 4, c: 51, f: 0.5 }, { date: '2025-03-01', name: 'Bad', grams: 'a', kcal: 1, p: 1, c: 1, f: 1 }, { date: 'x' }],
    weights: [{ date: '2025-03-01', kg: 72 }, { date: '2025-03-02', kg: 5 }, { date: '2025-03-03', kg: Infinity }],
  }));
  assert.deepEqual(out.sessions[0].entries[0].sets, [{ w: 62.5, r: 8, warm: false }, { w: '', r: 10, warm: false }]);
  assert.equal(out.meals.length, 1);
  assert.equal(out.meals[0].grams, 180);
  assert.equal(out.weights.length, 1);
});

test('sanitize survives wrong container types and huge/hostile names', () => {
  const out = C.sanitize({ v: 1, sessions: 'x', meals: {}, weights: 3, foods: [null, { name: 'a' }], exercises: [{ id: 'a', name: 'x'.repeat(5000), primary: ['chest'] }, { id: '', name: 'n' }], templates: [{ id: 't', ex: 'oops' }, 'x'] });
  assert.deepEqual(out.sessions, []);
  assert.equal(out.exercises.length, 1);
  assert.ok(out.exercises[0].name.length <= 120);
  assert.equal(out.exercises[0].primary, '');
  assert.deepEqual(out.templates[0].ex, []);
  assert.deepEqual(out.foods, []);
});

test('sanitized data feeds the heatmap and volume code without throwing', () => {
  const out = C.sanitize(base({ sessions: [{ date: '2025-03-01', entries: [{ exId: 'bench', sets: [{ w: 60, r: 8 }] }] }] }));
  const ex = [{ id: 'bench', name: 'Bench', primary: 'Chest', secondary: [], needs: [] }];
  assert.doesNotThrow(() => C.scopeVolume(out.sessions, ex, 'all', '2025-03-05', false));
});

test('sanitize leaves a missing needs list missing, so the seed upgrade can fill it', () => {
  const out = C.sanitize(base({ exercises: [{ id: 'bench', name: 'Bench', primary: 'Chest', secondary: [] }] }));
  assert.equal(out.exercises[0].needs, undefined);
});
