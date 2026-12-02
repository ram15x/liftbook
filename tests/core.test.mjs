import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.js';
import { SEED_EXERCISES, PRESETS, EQUIPMENT, PORTABLE } from '../exercises.js';

const ex = SEED_EXERCISES;
const mk = (id, date, entries, done = true) => ({ id, date, name: 'T', entries, done, startedAt: 0 });
const sets = (...rs) => rs.map((r) => ({ w: 50, r, warm: false }));

test('week starts on Monday, including Sunday and year boundaries', () => {
  assert.equal(C.weekStart('2026-12-01'), '2026-11-30'); // Tuesday
  assert.equal(C.weekStart('2026-11-30'), '2026-11-30'); // Monday
  assert.equal(C.weekStart('2026-12-06'), '2026-11-30'); // Sunday belongs to the previous Monday
  assert.equal(C.weekStart('2027-01-01'), '2026-12-28');
  assert.equal(C.addDays('2026-12-30', 3), '2027-01-02');
});

test('weekly volume counts working sets only, per primary muscle, in the right week', () => {
  const s = [
    mk('a', '2026-12-01', [
      { exId: 'bench', sets: [{ w: 20, r: 10, warm: true }, ...sets(8, 8, 7)] },
      { exId: 'squat', sets: sets(5, 5) },
    ]),
    mk('b', '2026-12-03', [{ exId: 'bench', sets: sets(8, 0) }]), // 0 reps: not counted
    mk('c', '2026-12-07', [{ exId: 'bench', sets: sets(8) }]), // next week
  ];
  const v = C.weeklyVolume(s, ex, '2026-11-30');
  assert.equal(v.Chest, 4); // 3 + 1, warm-up and zero-rep excluded
  assert.equal(v.Quads, 2);
  assert.equal(v.Triceps, 0);
  assert.equal(C.weeklyVolume(s, ex, '2026-12-07').Chest, 1);
});

test('indirect counting adds half a set per secondary muscle', () => {
  const s = [mk('a', '2026-12-01', [{ exId: 'bench', sets: sets(8, 8, 8, 8) }])];
  const v = C.weeklyVolume(s, ex, '2026-11-30', { indirect: true });
  assert.equal(v.Chest, 4);
  assert.equal(v.Triceps, 2);
  assert.equal(v.Shoulders, 2);
});

test('unknown exercise ids are skipped, not crashed on', () => {
  const s = [mk('a', '2026-12-01', [{ exId: 'gone', sets: sets(8) }])];
  assert.equal(Object.values(C.weeklyVolume(s, ex, '2026-11-30')).reduce((a, b) => a + b, 0), 0);
});

test('e1rm and load', () => {
  assert.equal(C.e1rm(100, 1), 100);
  assert.ok(Math.abs(C.e1rm(100, 10) - 133.33) < 0.01);
  assert.equal(C.e1rm(0, 5), 0);
  const s = mk('a', '2026-12-01', [{ exId: 'bench', sets: [{ w: 60, r: 5 }, { w: 20, r: 10, warm: true }] }]);
  assert.equal(C.sessionLoad(s), 300);
});

test('lastPerformance ignores the open session and unfinished ones', () => {
  const s = [
    mk('old', '2026-11-20', [{ exId: 'bench', sets: [{ w: 60, r: 8 }] }]),
    mk('new', '2026-11-27', [{ exId: 'bench', sets: [{ w: 62.5, r: 6 }] }]),
    mk('open', '2026-12-01', [{ exId: 'bench', sets: [{ w: 70, r: 5 }] }], false),
  ];
  const p = C.lastPerformance(s, 'bench', 'open');
  assert.equal(p.date, '2026-11-27');
  assert.equal(p.sets[0].w, 62.5);
  assert.equal(C.lastPerformance(s, 'squat'), null);
});

test('CSV escapes commas and quotes', () => {
  const custom = [...ex, { id: 'x', name: 'Odd, "name"', primary: 'Abs', secondary: [] }];
  const s = [mk('a', '2026-12-01', [{ exId: 'x', sets: [{ w: 5, r: 5 }] }])];
  const csv = C.toCSV(s, custom);
  assert.ok(csv.includes('"Odd, ""name"""'));
  assert.equal(csv.trim().split('\n').length, 2);
});

test('validate accepts good data and rejects bad', () => {
  const good = { v: 1, exercises: [], templates: [], sessions: [{ date: '2026-12-01', entries: [] }] };
  assert.equal(C.validate(good), null);
  assert.ok(C.validate({ ...good, v: 2 }));
  assert.ok(C.validate({ ...good, sessions: [{ date: 'yesterday', entries: [] }] }));
  assert.ok(C.validate(null));
});

test('library is consistent: unique ids, valid muscles, presets point at real exercises', () => {
  const ids = new Set(ex.map((e) => e.id));
  assert.equal(ids.size, ex.length);
  for (const e of ex) {
    assert.ok(C.MUSCLES.includes(e.primary), e.id);
    for (const m of e.secondary) assert.ok(C.MUSCLES.includes(m), e.id);
  }
  for (const p of PRESETS) for (const d of p.days) for (const id of d.ex) assert.ok(ids.has(id), id);
});

// ---------- v2 ----------
test('targets: known profile matches hand calculation', () => {
  // 25y male, 70 kg, 175 cm: BMR = 700 + 1093.75 - 125 + 5 = 1673.75; x1.55 = 2594.3
  const t = C.targets({ sex: 'm', age: 25, kg: 70, cm: 175, activity: 'moderate', goal: 'maintain' });
  assert.equal(t.bmr, 1674);
  assert.equal(t.tdee, 2594);
  assert.equal(t.kcal, 2590);
  assert.equal(t.protein, 126); // 1.8 g/kg
  assert.equal(t.fat, Math.round((2590 * 0.25) / 9));
  assert.equal(t.carbs, Math.round((2590 - 126 * 4 - t.fat * 9) / 4));
  const cut = C.targets({ sex: 'm', age: 25, kg: 70, cm: 175, activity: 'moderate', goal: 'cut' });
  assert.equal(cut.kcal, Math.round((2594.3 * 0.85) / 10) * 10);
  assert.equal(C.targets({ sex: 'f', age: 25, kg: 55, cm: 160, activity: 'light', goal: 'maintain' }).bmr, Math.round(550 + 1000 - 125 - 161));
});
test('targets: rejects nonsense and flags a target below BMR', () => {
  assert.equal(C.targets({ sex: 'm', age: 5, kg: 70, cm: 175 }), null);
  assert.equal(C.targets({ sex: 'm', age: 25, kg: 0, cm: 175 }), null);
  assert.equal(C.targets({ sex: 'm', age: 25, kg: 70, cm: 175, activity: 'sedentary', goal: 'cut' }).belowBmr, false);
});
test('scaling and summing macros', () => {
  const per100 = { kcal: 130, p: 2.7, c: 28, f: 0.3 };
  assert.deepEqual(C.scalePer100(per100, 200), { kcal: 260, p: 5.4, c: 56, f: 0.6 });
  assert.deepEqual(C.per100From({ grams: 200, kcal: 260, p: 5.4, c: 56, f: 0.6 }), per100);
  assert.equal(C.per100From({ grams: 0, kcal: 1, p: 1, c: 1, f: 1 }), null);
  const m = [{ date: 'd1', kcal: 100, p: 5, c: 10, f: 1 }, { date: 'd1', kcal: 50.4, p: 1.25, c: 2, f: 0 }, { date: 'd2', kcal: 999, p: 9, c: 9, f: 9 }];
  assert.deepEqual(C.sumMeals(m, 'd1'), { kcal: 150, p: 6.3, c: 12, f: 1, n: 2 });
});
test('parseLooseJSON handles fences, chatter, and garbage', () => {
  assert.deepEqual(C.parseLooseJSON('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(C.parseLooseJSON('Sure! Here you go: {"items":[{"x":1}]} Hope that helps}'), { items: [{ x: 1 }] });
  assert.deepEqual(C.parseLooseJSON('[1,2,3]'), [1, 2, 3]);
  assert.equal(C.parseLooseJSON('no json here'), null);
  assert.equal(C.parseLooseJSON('{broken'), null);
  assert.equal(C.parseLooseJSON(null), null);
});
test('normItems clamps, drops junk, and flags inconsistent calories', () => {
  const raw = { items: [
    { name: 'Rice', grams: 150, kcal: 195, protein_g: 4, carbs_g: 42, fat_g: 0.5 },
    { name: 'Bad grams', grams: -5, kcal: 10, protein_g: 1, carbs_g: 1, fat_g: 1 },
    { name: '', grams: 100, kcal: 10, protein_g: 1, carbs_g: 1, fat_g: 1 },
    { name: 'NaN', grams: 'abc', kcal: 10, protein_g: 1, carbs_g: 1, fat_g: 1 },
    { name: 'Huge', grams: 100, kcal: 99999, protein_g: 1, carbs_g: 1, fat_g: 1 },
    { name: 'Liar', grams: 100, kcal: 500, protein_g: 1, carbs_g: 1, fat_g: 1 },
  ] };
  const { items, dropped } = C.normItems(raw);
  assert.equal(dropped, 4);
  assert.equal(items.length, 2);
  assert.equal(items[0].inconsistent, false); // 4*4+4*42+9*.5=188.5 vs 195
  assert.equal(items[1].name, 'Liar');
  assert.equal(items[1].inconsistent, true);
  assert.deepEqual(C.normItems(null), { items: [], dropped: 0 });
  assert.equal(C.normItems([{ name: 'A', grams: 10, kcal: 10, p: 1, c: 1, f: 0 }]).items.length, 1); // array form + short keys
});
test('fromOFF reads kcal, falls back to kJ, rejects missing', () => {
  const ok = C.fromOFF({ status: 1, product: { product_name: 'Oats', brands: 'Quaker, X', nutriments: { 'energy-kcal_100g': 370, proteins_100g: 13, carbohydrates_100g: 60, fat_100g: 7 } } });
  assert.deepEqual(ok.per100, { kcal: 370, p: 13, c: 60, f: 7 });
  assert.equal(ok.name, 'Quaker Oats');
  assert.equal(C.fromOFF({ status: 'success', product: { product_name: 'Biscuit', nutriments: { energy_100g: 1884 } } }).per100.kcal, 450);
  assert.equal(C.fromOFF({ status: 0 }), null);
  assert.equal(C.fromOFF({ status: 1, product: { product_name: 'Mystery', nutriments: {} } }), null);
});
test('weight trend: average and weekly rate', () => {
  const w = [0, 7, 14, 21].map((d, i) => ({ date: C.addDays('2026-11-01', d), kg: 80 - i * 0.5 })); // -0.5 kg/week
  const t = C.weightTrend(w);
  assert.equal(t.rate, -0.5);
  assert.equal(t.avg.length, 4);
  assert.equal(C.weightTrend([{ date: '2026-11-01', kg: 80 }, { date: '2026-11-02', kg: 80 }]).rate, null); // too little data
  assert.equal(C.weightTrend([]).rate, null);
});
test('strength series gives one best-e1RM point per finished session', () => {
  const s = [
    mk('a', '2026-11-01', [{ exId: 'bench', sets: [{ w: 60, r: 5 }, { w: 50, r: 10 }] }]),
    mk('b', '2026-11-08', [{ exId: 'bench', sets: [{ w: 62.5, r: 5 }] }]),
    mk('c', '2026-11-09', [{ exId: 'squat', sets: [{ w: 80, r: 5 }] }]),
    mk('d', '2026-11-10', [{ exId: 'bench', sets: [{ w: 90, r: 5 }] }], false),
  ];
  const ser = C.strengthSeries(s, 'bench');
  assert.equal(ser.length, 2);
  assert.equal(ser[0].e1rm, 70); // 60x5 -> 70.0 ; 50x10 -> 66.7
  assert.equal(ser[1].w, 62.5);
});

// ---------- v3: gyms and equipment ----------
test('seed library: every need is a known equipment id, ids unique, presets valid', () => {
  const eq = new Set(EQUIPMENT.map((e) => e.id));
  assert.equal(eq.size, EQUIPMENT.length);
  for (const e of ex) for (const n of e.needs) assert.ok(eq.has(n), `${e.id} needs unknown ${n}`);
  for (const p of PORTABLE) assert.ok(eq.has(p), p);
  assert.ok(ex.length >= 50);
});
test('exAvailable follows the gym equipment; no needs means always available', () => {
  const byId = Object.fromEntries(ex.map((e) => [e.id, e]));
  const home = new Set(['dumbbell', 'bench']);
  assert.equal(C.exAvailable(byId.dbbench, home), true);
  assert.equal(C.exAvailable(byId.bench, home), false); // needs a barbell
  assert.equal(C.exAvailable(byId.pushup, home), true);
  assert.equal(C.exAvailable({ id: 'custom' }, new Set()), true);
  assert.equal(C.exAvailable(byId.legpress, home), false);
});
test('portable lifts keep their history across gyms; machines do not', () => {
  const byId = Object.fromEntries(ex.map((e) => [e.id, e]));
  assert.equal(C.exPortable(byId.bench, PORTABLE), true);
  assert.equal(C.exPortable(byId.pullup, PORTABLE), true);
  assert.equal(C.exPortable(byId.legpress, PORTABLE), false);
  assert.equal(C.exPortable(byId.cblrow, PORTABLE), false);
  const s = [
    { ...mk('a', '2026-11-01', [{ exId: 'legpress', sets: sets(10) }]), gymId: 'g1' },
    { ...mk('b', '2026-11-02', [{ exId: 'legpress', sets: sets(10) }]), gymId: 'g2' },
    mk('old', '2026-10-01', [{ exId: 'legpress', sets: sets(10) }]), // pre-gym data has no gymId
  ];
  assert.equal(C.forExercise(s, byId.bench, 'g1', PORTABLE).length, 3);
  assert.deepEqual(C.forExercise(s, byId.legpress, 'g1', PORTABLE).map((x) => x.id), ['a', 'old']);
  assert.equal(C.forExercise(s, undefined, 'g1', PORTABLE).length, 3);
});
test('appendEntry groups by day and gym', () => {
  const list = [];
  const ctx = (id, gymId, date = '2026-12-02') => ({ id, date, gymId, name: 'W', now: 1 });
  const a = C.appendEntry(list, ctx('s1', 'g1'), { exId: 'bench', sets: sets(5) });
  const b = C.appendEntry(list, ctx('s2', 'g1'), { exId: 'row', sets: sets(5) });
  assert.equal(a, b);
  assert.equal(list.length, 1);
  assert.equal(list[0].entries.length, 2);
  assert.equal(list[0].done, true);
  C.appendEntry(list, ctx('s3', 'g2'), { exId: 'bench', sets: sets(5) }); // other gym, same day
  C.appendEntry(list, ctx('s4', 'g1', '2026-12-03'), { exId: 'bench', sets: sets(5) }); // other day
  assert.equal(list.length, 3);
  assert.equal(C.weeklyVolume(list, ex, '2026-11-30').Chest, 3);
});

// ---------- v3: heatmap ----------
const T0 = '2026-12-02'; // a Wednesday; its week starts 2026-11-30
const chestDay = (id, date, n) => mk(id, date, [{ exId: 'bench', sets: sets(...Array(n).fill(8)) }]);

test('scopeVolume: week, session and averaged windows', () => {
  const s = [chestDay('a', '2026-12-01', 4), chestDay('b', '2026-11-30', 2), chestDay('c', '2026-11-20', 6), chestDay('d', '2026-10-01', 12)];
  assert.equal(C.scopeVolume(s, ex, 'week', T0).values.Chest, 6);       // 4 + 2, this Mon-Sun week only
  assert.equal(C.scopeVolume(s, ex, 'session', T0).values.Chest, 4);    // latest day only
  const month = C.scopeVolume(s, ex, 'month', T0);                       // 28 days: a, b, c -> 12 sets / 4 weeks
  assert.equal(month.values.Chest, 3);
  assert.equal(month.weeks, 4);
  const all = C.scopeVolume(s, ex, 'all', T0);                           // since 2026-10-01 = 63 days = 9 weeks, 24 sets
  assert.equal(all.weeks, 9);
  assert.equal(all.values.Chest, 2.7);
  assert.equal(C.scopeVolume([], ex, 'week', T0).empty, true);
});

test('scopeVolume: a new user is not diluted by weeks that did not exist yet', () => {
  const s = [chestDay('a', '2026-12-01', 6)]; // first ever workout yesterday
  assert.equal(C.scopeVolume(s, ex, 'month', T0).weeks, 1);
  assert.equal(C.scopeVolume(s, ex, 'month', T0).values.Chest, 6);
  assert.equal(C.scopeVolume(s, ex, 'year', T0).values.Chest, 6);
  const ind = C.scopeVolume(s, ex, 'week', T0, { indirect: true }).values;
  assert.equal(ind.Triceps, 3); // 6 sets x 0.5
});

test('scopeVolume ignores unfinished sessions and future dates', () => {
  const s = [mk('a', '2026-12-01', [{ exId: 'bench', sets: sets(8) }], false), chestDay('f', '2026-12-05', 5), chestDay('g', '2026-12-01', 2)];
  assert.equal(C.scopeVolume(s, ex, 'week', T0).values.Chest, 2);
});

test('levelFor: thresholds, and session judged against half the range', () => {
  assert.deepEqual([0, 4, 9, 10, 20, 21].map((v) => C.levelFor(v, 'week', 10, 20)), [0, 1, 2, 3, 3, 4]);
  assert.deepEqual([0, 2, 4, 5, 10, 11].map((v) => C.levelFor(v, 'session', 10, 20)), [0, 1, 2, 3, 3, 4]);
});

test('muscleTrend: progressing, steady, slipping, and not enough data', () => {
  const series = (weights) => weights.map((w, i) => mk('t' + i, C.addDays('2026-11-04', i * 7), [{ exId: 'bench', sets: [{ w, r: 5, warm: false }] }]));
  const up = C.muscleTrend(series([60, 62.5, 65, 67.5]), ex, 'Chest', 'g1', PORTABLE, T0);
  assert.equal(up.status, 'progressing');
  assert.ok(up.pct > 2);
  assert.equal(C.muscleTrend(series([60, 60, 60, 60]), ex, 'Chest', 'g1', PORTABLE, T0).status, 'steady');
  assert.equal(C.muscleTrend(series([70, 67.5, 65, 62.5]), ex, 'Chest', 'g1', PORTABLE, T0).status, 'slipping');
  assert.equal(C.muscleTrend(series([60, 65]), ex, 'Chest', 'g1', PORTABLE, T0).status, 'insufficient'); // only 2 sessions
  const tooClose = [0, 1, 2].map((i) => mk('c' + i, C.addDays('2026-11-25', i), [{ exId: 'bench', sets: [{ w: 60 + i, r: 5, warm: false }] }]));
  assert.equal(C.muscleTrend(tooClose, ex, 'Chest', 'g1', PORTABLE, T0).status, 'insufficient'); // 3 sessions but under 14 days
  const old = [0, 1, 2].map((i) => mk('o' + i, C.addDays('2026-06-01', i * 10), [{ exId: 'bench', sets: [{ w: 60 + i * 5, r: 5, warm: false }] }]));
  assert.equal(C.muscleTrend(old, ex, 'Chest', 'g1', PORTABLE, T0).status, 'insufficient'); // older than 12 weeks
  assert.equal(C.muscleTrend(series([60, 62.5, 65]), ex, 'Calves', 'g1', PORTABLE, T0).status, 'insufficient'); // no lift for that muscle
});

test('balanceNotes only flags large gaps with enough volume', () => {
  const base = Object.fromEntries(C.MUSCLES.map((m) => [m, 0]));
  assert.deepEqual(C.balanceNotes({ ...base, Chest: 12, Back: 6 }), [{ more: 'Chest', less: 'Back', ratio: 2 }]);
  assert.deepEqual(C.balanceNotes({ ...base, Chest: 12, Back: 10 }), []);   // close enough
  assert.deepEqual(C.balanceNotes({ ...base, Chest: 3, Back: 0 }), []);     // too little volume to judge
  assert.equal(C.balanceNotes({ ...base, Quads: 5, Hamstrings: 1 })[0].less, 'Hamstrings');
});

test('topExercises and lastTrained', () => {
  const s = [mk('a', '2026-12-01', [{ exId: 'bench', sets: sets(8, 8, 8) }, { exId: 'incdb', sets: sets(8) }, { exId: 'squat', sets: sets(5) }]), chestDay('b', '2026-11-10', 3)];
  assert.deepEqual(C.topExercises(s, ex, 'Chest', 'week', T0), [{ name: 'Bench Press (Barbell)', sets: 3 }, { name: 'Incline Press (Dumbbell)', sets: 1 }]);
  assert.equal(C.topExercises(s, ex, 'Chest', 'week', T0, { indirect: true }).length, 2);
  assert.equal(C.lastTrained(s, ex, 'Chest', T0), '2026-12-01');
  assert.equal(C.lastTrained(s, ex, 'Calves', T0), null);
  assert.equal(C.daysBetween('2026-11-30', '2026-12-02'), 2);
});
