// Pure logic, no DOM. Runs in the browser and in node (tests).

export const MUSCLES = [
  'Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps',
  'Quads', 'Hamstrings', 'Glutes', 'Calves', 'Abs', 'Forearms',
];

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(s, n) {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}
// Weeks run Monday to Sunday, in local time.
export function weekStart(s) {
  const d = parseYmd(s);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return ymd(d);
}

// A "working set" is a non-warm-up set with at least one rep.
export const isWorking = (st) => !st.warm && Number(st.r) > 0;

// Weekly hard-set count per muscle. Direct = exercise's primary muscle.
// With indirect on, each secondary muscle gets half a set (a convention, not a measurement).
export function weeklyVolume(sessions, exercises, wk, { indirect = false } = {}) {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const out = Object.fromEntries(MUSCLES.map((m) => [m, 0]));
  for (const s of sessions) {
    if (weekStart(s.date) !== wk) continue;
    for (const en of s.entries) {
      const ex = byId.get(en.exId);
      if (!ex) continue;
      const n = en.sets.filter(isWorking).length;
      if (ex.primary in out) out[ex.primary] += n;
      if (indirect) for (const m of ex.secondary || []) if (m in out) out[m] += n * 0.5;
    }
  }
  return out;
}

// Epley estimate. Unreliable above ~10 reps, so it is only used for trends.
export function e1rm(w, r) {
  w = Number(w); r = Number(r);
  if (!(w > 0) || !(r > 0)) return 0;
  return r === 1 ? w : w * (1 + r / 30);
}

export function sessionLoad(session) {
  let t = 0;
  for (const en of session.entries)
    for (const st of en.sets) if (isWorking(st)) t += (Number(st.w) || 0) * Number(st.r);
  return t;
}

// Most recent finished session (other than `excludeId`) that has working sets for exId.
export function lastPerformance(sessions, exId, excludeId = null) {
  const done = sessions
    .filter((s) => s.done && s.id !== excludeId)
    .sort((a, b) => (a.date === b.date ? (a.startedAt || 0) - (b.startedAt || 0) : a.date < b.date ? -1 : 1));
  for (let i = done.length - 1; i >= 0; i--) {
    const en = done[i].entries.find((e) => e.exId === exId);
    if (en && en.sets.some(isWorking)) return { date: done[i].date, sets: en.sets.filter(isWorking) };
  }
  return null;
}

// Best estimated 1RM per exercise, over finished sessions.
export function bestE1rm(sessions, exId) {
  let best = 0;
  for (const s of sessions)
    if (s.done)
      for (const en of s.entries)
        if (en.exId === exId) for (const st of en.sets) if (isWorking(st)) best = Math.max(best, e1rm(st.w, st.r));
  return best;
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCSV(sessions, exercises) {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const rows = [['date', 'session', 'exercise', 'primary_muscle', 'set', 'weight', 'reps', 'warmup']];
  for (const s of [...sessions].sort((a, b) => (a.date < b.date ? -1 : 1)))
    for (const en of s.entries)
      en.sets.forEach((st, i) => {
        const ex = byId.get(en.exId);
        rows.push([s.date, s.name, ex ? ex.name : en.exId, ex ? ex.primary : '', i + 1, st.w ?? '', st.r ?? '', st.warm ? 1 : 0]);
      });
  return rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

// Returns an error string, or null when the object looks like our data.
export function validate(d) {
  if (!d || typeof d !== 'object') return 'Not a Liftbook file.';
  if (d.v !== 1) return 'Unknown file version.';
  if (!Array.isArray(d.exercises) || !Array.isArray(d.sessions) || !Array.isArray(d.templates))
    return 'Missing exercises, sessions or templates.';
  for (const k of ['meals', 'weights', 'foods'])
    if (d[k] !== undefined && !Array.isArray(d[k])) return `${k} must be a list.`;
  for (const s of d.sessions) {
    if (!s || typeof s !== 'object') return 'A session is not an object.';
    if (typeof s.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s.date)) return 'A session has a bad date.';
    if (!Array.isArray(s.entries)) return 'A session has no entries.';
  }
  return null;
}

// ---------- v2: targets, food, trends ----------

export const ACTIVITY = { sedentary: 1.2, light: 1.375, moderate: 1.55, high: 1.725 };
const GOAL_ADJ = { cut: -0.15, maintain: 0, bulk: 0.1 };

// Mifflin-St Jeor resting energy estimate (kcal/day).
export function bmr({ sex, kg, cm, age }) {
  const b = 10 * kg + 6.25 * cm - 5 * age;
  return sex === 'f' ? b - 161 : b + 5;
}

// Daily targets from a profile. Returns null when inputs are unusable.
// These are formula estimates (typically off by a few hundred kcal for an individual),
// so the UI should say to adjust from the weight trend.
export function targets(p) {
  const kg = Number(p?.kg), cm = Number(p?.cm), age = Number(p?.age);
  if (!(kg > 25 && kg < 300 && cm > 100 && cm < 250 && age >= 14 && age <= 90)) return null;
  const b = bmr({ sex: p.sex, kg, cm, age });
  const tdee = b * (ACTIVITY[p.activity] ?? ACTIVITY.light);
  const kcal = Math.round((tdee * (1 + (GOAL_ADJ[p.goal] ?? 0))) / 10) * 10;
  const protein = Math.round(kg * (Number(p.proteinPerKg) || 1.8));
  const fat = Math.round((kcal * (Number(p.fatPct) || 0.25)) / 9);
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return { bmr: Math.round(b), tdee: Math.round(tdee), kcal, protein, fat, carbs, belowBmr: kcal < b };
}

const r1 = (x) => Math.round(x * 10) / 10;
export function scalePer100(per100, grams) {
  const k = Number(grams) / 100;
  return { kcal: Math.round(per100.kcal * k), p: r1(per100.p * k), c: r1(per100.c * k), f: r1(per100.f * k) };
}
export function per100From(item) {
  const g = Number(item.grams);
  if (!(g > 0)) return null;
  const k = 100 / g;
  return { kcal: Math.round(item.kcal * k), p: r1(item.p * k), c: r1(item.c * k), f: r1(item.f * k) };
}
export function sumMeals(meals, date) {
  const t = { kcal: 0, p: 0, c: 0, f: 0, n: 0 };
  for (const m of meals) if (m.date === date) { t.kcal += +m.kcal || 0; t.p += +m.p || 0; t.c += +m.c || 0; t.f += +m.f || 0; t.n++; }
  return { kcal: Math.round(t.kcal), p: r1(t.p), c: r1(t.c), f: r1(t.f), n: t.n };
}

// Pull the first JSON object/array out of model text (handles ```json fences and chatter).
export function parseLooseJSON(text) {
  if (typeof text !== 'string') return null;
  const t = text.replace(/```(?:json)?/gi, '');
  const start = t.search(/[[{]/);
  if (start < 0) return null;
  const open = t[start], close = open === '{' ? '}' : ']';
  for (let end = t.lastIndexOf(close); end > start; end = t.lastIndexOf(close, end - 1)) {
    try { return JSON.parse(t.slice(start, end + 1)); } catch (e) { /* try a shorter slice */ }
  }
  return null;
}

// Normalise model output into food items. Never trusts numbers: drops junk, clamps, flags
// items whose calories disagree with their macros (4p + 4c + 9f) by more than 35%.
export function normItems(raw) {
  const arr = Array.isArray(raw) ? raw : raw?.items;
  if (!Array.isArray(arr)) return { items: [], dropped: 0 };
  const items = []; let dropped = 0;
  for (const x of arr) {
    const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : NaN; };
    const name = typeof x?.name === 'string' ? x.name.trim().slice(0, 80) : '';
    const grams = num(x?.grams), kcal = num(x?.kcal), p = num(x?.protein_g ?? x?.p), c = num(x?.carbs_g ?? x?.c), f = num(x?.fat_g ?? x?.f);
    if (!name || ![grams, kcal, p, c, f].every(Number.isFinite) || grams <= 0 || grams > 3000 || kcal > 5000) { dropped++; continue; }
    const fromMacros = 4 * p + 4 * c + 9 * f;
    const inconsistent = kcal > 20 && Math.abs(fromMacros - kcal) / kcal > 0.35;
    items.push({ name, grams: Math.round(grams), kcal: Math.round(kcal), p: r1(p), c: r1(c), f: r1(f), inconsistent });
  }
  return { items, dropped };
}

// Open Food Facts product response (v2 or v3) -> per-100g food, or null if it has no calories.
export function fromOFF(json) {
  const pr = json?.product;
  if (!pr || json.status === 0 || json.status === 'failure') return null;
  const n = pr.nutriments || {};
  let kcal = Number(n['energy-kcal_100g']);
  if (!Number.isFinite(kcal)) { const kj = Number(n['energy_100g']); kcal = Number.isFinite(kj) ? kj / 4.184 : NaN; }
  if (!Number.isFinite(kcal)) return null;
  const g = (k) => (Number.isFinite(Number(n[k])) ? Number(n[k]) : 0);
  const name = [pr.brands && String(pr.brands).split(',')[0].trim(), pr.product_name || pr.generic_name].filter(Boolean).join(' ').slice(0, 80);
  return { name: name || 'Unnamed product', per100: { kcal: Math.round(kcal), p: r1(g('proteins_100g')), c: r1(g('carbohydrates_100g')), f: r1(g('fat_100g')) }, serving: pr.serving_size || '' };
}

// Weight trend: simple 7-day trailing average, and kg/week by least squares over the last 28 days.
export function weightTrend(weights) {
  const w = [...weights].sort((a, b) => (a.date < b.date ? -1 : 1));
  const day = (s) => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
  const avg = w.map((x) => {
    const near = w.filter((y) => day(y.date) <= day(x.date) && day(y.date) > day(x.date) - 7);
    return { date: x.date, kg: r1(near.reduce((a, y) => a + Number(y.kg), 0) / near.length) };
  });
  let rate = null;
  if (w.length) {
    const last = day(w.at(-1).date);
    const pts = w.filter((x) => day(x.date) >= last - 28).map((x) => [day(x.date), Number(x.kg)]);
    const span = pts.length ? pts.at(-1)[0] - pts[0][0] : 0;
    if (pts.length >= 3 && span >= 7) {
      const mx = pts.reduce((a, q) => a + q[0], 0) / pts.length, my = pts.reduce((a, q) => a + q[1], 0) / pts.length;
      const den = pts.reduce((a, q) => a + (q[0] - mx) ** 2, 0);
      if (den > 0) rate = r1((pts.reduce((a, q) => a + (q[0] - mx) * (q[1] - my), 0) / den) * 7);
    }
  }
  return { avg, rate };
}

// Best estimated 1RM per finished session for one exercise, oldest first.
export function strengthSeries(sessions, exId) {
  const out = [];
  for (const s of [...sessions].filter((x) => x.done).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.startedAt || 0) - (b.startedAt || 0)))) {
    const en = s.entries.find((e) => e.exId === exId);
    if (!en) continue;
    let best = 0, top = null;
    for (const st of en.sets) if (isWorking(st)) { const v = e1rm(st.w, st.r); if (v > best) { best = v; top = st; } }
    if (best > 0) out.push({ date: s.date, e1rm: r1(best), w: top.w, r: top.r });
  }
  return out;
}

// ---------- v3: gyms and equipment ----------

// Does this gym (a Set of equipment ids) have everything the exercise needs?
export function exAvailable(ex, equip) {
  return (ex.needs || []).every((n) => equip.has(n));
}

// Machine/cable weights are not comparable between gyms; free weights are.
export function exPortable(ex, portable) {
  return (ex.needs || []).every((n) => portable.has(n));
}

// Sessions that are comparable for this exercise: all of them if portable, else only this gym's
// (older sessions saved before gyms existed have no gymId and are kept).
export function forExercise(sessions, ex, gymId, portable) {
  if (!ex || exPortable(ex, portable)) return sessions;
  return sessions.filter((s) => !s.gymId || s.gymId === gymId);
}

// Add an exercise entry to the session for that day and gym, creating the session if needed.
export function appendEntry(sessions, { date, gymId, name, now, id }, entry) {
  let s = sessions.find((x) => x.date === date && x.gymId === gymId);
  if (!s) {
    s = { id, date, gymId, name, startedAt: now, done: true, entries: [] };
    sessions.push(s);
  }
  s.entries.push(entry);
  return s;
}

// ---------- v3: body heatmap ----------
// One metric for every time scope: sets per week. "session" is the raw sets of the latest logged day,
// "week" the current Monday-Sunday week, and month/year/all are average sets per week over a rolling
// window that never reaches back before your first workout (skipped weeks count as zero).

export const SCOPES = ['session', 'week', 'month', 'year', 'all'];

const dayIdx = (s) => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
export const daysBetween = (a, b) => dayIdx(b) - dayIdx(a);

export function firstDate(sessions) {
  return sessions.reduce((m, s) => (!m || s.date < m ? s.date : m), null);
}

function setsBySession(s, byId, indirect) {
  const out = {};
  for (const en of s.entries) {
    const ex = byId.get(en.exId);
    if (!ex) continue;
    const n = en.sets.filter(isWorking).length;
    if (!n) continue;
    out[ex.primary] = (out[ex.primary] || 0) + n;
    if (indirect) for (const m of ex.secondary || []) out[m] = (out[m] || 0) + n * 0.5;
  }
  return out;
}

// Sessions inside the scope, how many weeks the window spans, and a human label.
export function windowSessions(sessions, scope, today) {
  const done = sessions.filter((s) => s.done && s.date <= today);
  if (scope === 'session') {
    const last = done.reduce((m, s) => (!m || s.date > m ? s.date : m), null);
    return { list: last ? done.filter((s) => s.date === last) : [], weeks: 1, label: last ? `Latest workout, ${last}` : 'No workouts yet', start: last, end: last };
  }
  if (scope === 'week') {
    const start = weekStart(today);
    return { list: done.filter((s) => s.date >= start), weeks: 1, label: `This week (from ${start})`, start, end: addDays(start, 6) };
  }
  const first = firstDate(done);
  const since = first ? daysBetween(first, today) + 1 : 1;
  const days = Math.max(1, scope === 'month' ? Math.min(28, since) : scope === 'year' ? Math.min(365, since) : since);
  const start = addDays(today, -(days - 1));
  const names = { month: 'Last 4 weeks', year: 'Last 12 months', all: 'All time' };
  return { list: done.filter((s) => s.date >= start), weeks: Math.max(1, days / 7), label: `${names[scope]}, average per week`, start, end: today };
}

export function scopeVolume(sessions, exercises, scope, today, { indirect = false } = {}) {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const w = windowSessions(sessions, scope, today);
  const values = Object.fromEntries(MUSCLES.map((m) => [m, 0]));
  for (const s of w.list) for (const [m, n] of Object.entries(setsBySession(s, byId, indirect))) if (m in values) values[m] += n;
  for (const m of MUSCLES) values[m] = Math.round((values[m] / w.weeks) * 10) / 10;
  return { values, label: w.label, weeks: w.weeks, empty: w.list.length === 0 };
}

// 0 none, 1 low (under half your range), 2 below range, 3 in range, 4 above.
// A single session is judged against half the weekly range (assumes about two sessions per muscle a week).
export function levelFor(v, scope, lo, hi) {
  if (!(v > 0)) return 0;
  const k = scope === 'session' ? 0.5 : 1;
  const L = lo * k, H = hi * k;
  return v < L * 0.5 ? 1 : v < L ? 2 : v <= H ? 3 : 4;
}

// Strength direction for a muscle from the lifts whose primary muscle it is.
// Needs 3+ sessions over 14+ days on a lift within the last 12 weeks. +-2% per month is called steady.
// These thresholds are rules of thumb: e1RM wobbles several percent between sessions.
export function muscleTrend(sessions, exercises, muscle, gymId, portable, today) {
  const slopes = [];
  for (const ex of exercises.filter((e) => e.primary === muscle)) {
    const ser = strengthSeries(forExercise(sessions, ex, gymId, portable), ex.id).filter((p) => daysBetween(p.date, today) <= 84 && daysBetween(p.date, today) >= 0);
    if (ser.length < 3 || daysBetween(ser[0].date, ser.at(-1).date) < 14) continue;
    const pts = ser.map((p) => [dayIdx(p.date), p.e1rm]);
    const mx = pts.reduce((a, q) => a + q[0], 0) / pts.length, my = pts.reduce((a, q) => a + q[1], 0) / pts.length;
    const den = pts.reduce((a, q) => a + (q[0] - mx) ** 2, 0);
    if (den > 0) slopes.push(((pts.reduce((a, q) => a + (q[0] - mx) * (q[1] - my), 0) / den) * 30 / my) * 100);
  }
  if (!slopes.length) return { status: 'insufficient', pct: null, n: 0 };
  const pct = Math.round((slopes.reduce((a, b) => a + b, 0) / slopes.length) * 10) / 10;
  return { status: pct > 2 ? 'progressing' : pct < -2 ? 'slipping' : 'steady', pct, n: slopes.length };
}

// Gentle imbalance flags between opposing muscles, from average weekly sets. Never prescriptive.
const PAIRS = [['Chest', 'Back'], ['Quads', 'Hamstrings'], ['Biceps', 'Triceps']];
export function balanceNotes(avg) {
  const notes = [];
  for (const [a, b] of PAIRS) {
    const hi = Math.max(avg[a], avg[b]), lo = Math.min(avg[a], avg[b]);
    if (hi >= 4 && lo / hi < 0.6) {
      const [more, less] = avg[a] >= avg[b] ? [a, b] : [b, a];
      notes.push({ more, less, ratio: Math.round((hi / Math.max(lo, 0.1)) * 10) / 10 });
    }
  }
  return notes;
}

// Exercises that contributed most sets to a muscle inside a scope.
export function topExercises(sessions, exercises, muscle, scope, today, { indirect = false } = {}) {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const tally = new Map();
  for (const s of windowSessions(sessions, scope, today).list)
    for (const en of s.entries) {
      const ex = byId.get(en.exId);
      if (!ex) continue;
      const n = en.sets.filter(isWorking).length;
      const credit = ex.primary === muscle ? n : indirect && (ex.secondary || []).includes(muscle) ? n * 0.5 : 0;
      if (credit) tally.set(ex.name, (tally.get(ex.name) || 0) + credit);
    }
  return [...tally].map(([name, sets]) => ({ name, sets })).sort((a, b) => b.sets - a.sets).slice(0, 3);
}

export function lastTrained(sessions, exercises, muscle, today) {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  let last = null;
  for (const s of sessions) {
    if (!s.done || s.date > today || (last && s.date <= last)) continue;
    if (s.entries.some((en) => byId.get(en.exId)?.primary === muscle && en.sets.some(isWorking))) last = s.date;
  }
  return last;
}

// ---------- hardening: clean untrusted stored/imported data ----------
// Anything loaded from a file, IndexedDB or old localStorage goes through here, so a hand-edited or
// corrupt backup cannot crash rendering. Bad rows are dropped and counted, never guessed at.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s) => {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const str = (x, max = 120) => (typeof x === 'string' ? x.slice(0, max) : '');
const fin = (x, lo, hi) => { const n = typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? Number(x) : NaN; return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

export function sanitize(d) {
  let dropped = 0;
  const rid = (x, i, p) => (typeof x === 'string' && x ? x.slice(0, 40) : `${p}${i}${Math.random().toString(36).slice(2, 6)}`);
  const list = (a) => (Array.isArray(a) ? a : []);

  const sessions = [];
  list(d.sessions).forEach((s, i) => {
    if (!isObj(s) || !validDate(s.date)) { dropped++; return; }
    const entries = [];
    for (const en of list(s.entries)) {
      if (!isObj(en) || typeof en.exId !== 'string') { dropped++; continue; }
      const sets = [];
      for (const st of list(en.sets)) {
        if (!isObj(st)) { dropped++; continue; }
        const r = fin(st.r, 0, 1000);
        const w = st.w === '' || st.w == null ? '' : fin(st.w, 0, 5000);
        if (r === null || w === null) { dropped++; continue; }
        sets.push({ w, r, warm: !!st.warm });
      }
      if (sets.length) entries.push({ ...en, id: rid(en.id, i, 'e'), exId: en.exId, sets });
      else dropped++;
    }
    if (entries.length) sessions.push({ ...s, id: rid(s.id, i, 's'), gymId: str(s.gymId, 40), name: str(s.name), done: true, entries });
    else dropped++;
  });

  const meals = [];
  list(d.meals).forEach((m, i) => {
    if (!isObj(m) || !validDate(m.date)) { dropped++; return; }
    const v = {}; let ok = true;
    for (const k of ['grams', 'kcal', 'p', 'c', 'f']) { v[k] = fin(m[k], 0, 100000); if (v[k] === null) ok = false; }
    if (!ok) { dropped++; return; }
    meals.push({ ...m, ...v, id: rid(m.id, i, 'm'), name: str(m.name) || 'Food', meal: str(m.meal, 20) || 'Snack' });
  });

  const weights = [];
  list(d.weights).forEach((w, i) => {
    const kg = isObj(w) ? fin(w.kg, 20, 400) : null;
    if (kg === null || !validDate(w.date)) { dropped++; return; }
    weights.push({ ...w, id: rid(w.id, i, 'w'), kg });
  });

  const foods = [];
  list(d.foods).forEach((f, i) => {
    const p = isObj(f) && isObj(f.per100) ? f.per100 : null;
    const kcal = p ? fin(p.kcal, 0, 1000) : null;
    if (!p || kcal === null || !str(f.name)) { dropped++; return; }
    foods.push({ ...f, id: rid(f.id, i, 'f'), name: str(f.name), per100: { ...p, kcal } });
  });

  const exercises = [];
  list(d.exercises).forEach((e, i) => {
    if (!isObj(e) || !str(e.name) || typeof e.id !== 'string' || !e.id) { dropped++; return; }
    exercises.push({ ...e, name: str(e.name), primary: typeof e.primary === 'string' ? e.primary : '', secondary: list(e.secondary).filter((x) => typeof x === 'string'), needs: Array.isArray(e.needs) ? e.needs.filter((x) => typeof x === 'string') : undefined }); // undefined = old save; merge() fills it from the seed
  });

  const templates = [];
  list(d.templates).forEach((t, i) => {
    if (!isObj(t) || typeof t.id !== 'string') { dropped++; return; }
    templates.push({ ...t, name: str(t.name) || 'Day', ex: list(t.ex).filter((x) => typeof x === 'string') });
  });

  return { ...d, sessions, meals, weights, foods, exercises, templates, dropped };
}

// ---------- totals for a day, week, month, year or all time ----------
export const PERIODS = ['day', 'week', 'month', 'year', 'all'];

// Inclusive date range [start, end] for the period containing `anchor` (YYYY-MM-DD).
export function periodRange(period, anchor, firstDay = null, lastDay = null) {
  const [y, m] = anchor.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  if (period === 'day') return [anchor, anchor];
  if (period === 'week') { const s = weekStart(anchor); return [s, addDays(s, 6)]; }
  if (period === 'month') return [`${y}-${pad(m)}-01`, `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`];
  if (period === 'year') return [`${y}-01-01`, `${y}-12-31`];
  return [firstDay || anchor, lastDay || anchor];
}

// Move the anchor one period back (-1) or forward (+1).
export function shiftAnchor(period, anchor, dir) {
  const [y, m, d] = anchor.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  if (period === 'day') return addDays(anchor, dir);
  if (period === 'week') return addDays(anchor, 7 * dir);
  if (period === 'month') { const t = new Date(Date.UTC(y, m - 1 + dir, 1)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-01`; }
  if (period === 'year') return `${y + dir}-${pad(m)}-${pad(Math.min(d, 28))}`;
  return anchor;
}

export function totals(sessions, meals, weights, exercises, period, anchor) {
  const all = [...sessions.map((s) => s.date), ...meals.map((x) => x.date), ...weights.map((w) => w.date)].sort();
  const [start, end] = periodRange(period, anchor, all[0], all.at(-1));
  const inR = (d) => d >= start && d <= end;
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const t = { period, start, end, days: 0, sessions: 0, exercises: 0, sets: 0, reps: 0, volume: 0, topLift: null, byMuscle: {}, byExercise: {}, breakdown: [],
    food: { days: 0, kcal: 0, p: 0, c: 0, f: 0, avgKcal: 0, avgP: 0 }, weight: { first: null, last: null, delta: null, n: 0 } };
  const dayKeys = new Set(); const perDay = new Map(); const perMonth = new Map();
  for (const s of sessions) {
    if (!inR(s.date)) continue;
    t.sessions++; dayKeys.add(s.date);
    for (const en of s.entries) {
      const work = en.sets.filter(isWorking);
      if (!work.length) continue;
      t.exercises++;
      const name = byId.get(en.exId)?.name ?? 'Deleted exercise';
      const row = t.byExercise[en.exId] || (t.byExercise[en.exId] = { id: en.exId, name, sets: 0, reps: 0, volume: 0, best: 0 });
      for (const st of work) {
        const w = Number(st.w) || 0, r = Number(st.r), vol = w * r, e = e1rm(st.w, st.r);
        t.sets++; t.reps += r; t.volume += vol;
        row.sets++; row.reps += r; row.volume += vol; row.best = Math.max(row.best, e);
        if (!t.topLift || e > t.topLift.e1rm) t.topLift = { name, w, r, e1rm: e };
        const mu = byId.get(en.exId)?.primary; if (mu) t.byMuscle[mu] = (t.byMuscle[mu] || 0) + 1;
        const d = perDay.get(s.date) || { key: s.date, sets: 0, volume: 0 }; d.sets++; d.volume += vol; perDay.set(s.date, d);
        const mk = s.date.slice(0, 7), mo = perMonth.get(mk) || { key: mk, sets: 0, volume: 0 }; mo.sets++; mo.volume += vol; perMonth.set(mk, mo);
      }
    }
  }
  t.days = dayKeys.size;
  t.volume = Math.round(t.volume);
  const foodDays = new Set();
  for (const m of meals) if (inR(m.date)) { foodDays.add(m.date); t.food.kcal += +m.kcal || 0; t.food.p += +m.p || 0; t.food.c += +m.c || 0; t.food.f += +m.f || 0; }
  t.food.days = foodDays.size;
  if (foodDays.size) { t.food.avgKcal = Math.round(t.food.kcal / foodDays.size); t.food.avgP = Math.round(t.food.p / foodDays.size); }
  for (const k of ['kcal', 'p', 'c', 'f']) t.food[k] = Math.round(t.food[k]);
  const ws = weights.filter((w) => inR(w.date)).sort((a, b) => (a.date < b.date ? -1 : 1));
  t.weight.n = ws.length;
  if (ws.length) { t.weight.first = +ws[0].kg; t.weight.last = +ws.at(-1).kg; t.weight.delta = ws.length > 1 ? Math.round((t.weight.last - t.weight.first) * 10) / 10 : null; }
  if (period === 'year' || period === 'all') t.breakdown = [...perMonth.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  else if (period === 'day') t.breakdown = Object.values(t.byExercise).sort((a, b) => b.volume - a.volume).map((x) => ({ key: x.name, sets: x.sets, volume: Math.round(x.volume) }));
  else { // week or month: every calendar day, so rest days show as gaps
    const n = daysBetween(start, end) + 1;
    for (let i = 0; i < n; i++) { const k = addDays(start, i), d = perDay.get(k); t.breakdown.push({ key: k, sets: d?.sets || 0, volume: Math.round(d?.volume || 0) }); }
  }
  return t;
}

// ---------- AI Coach: facts computed in code, never by the model ----------
// The model only gets these numbers and is told to argue from them. It is not asked to count anything.

// Validate an exercise the model proposes (e.g. a gym-specific machine). Untrusted input.
export function normExercise(raw, equipIds = []) {
  if (!raw || typeof raw !== 'object' || raw.unknown === true) return null;
  const name = typeof raw.name === 'string' ? raw.name.replace(/[<>]/g, '').trim().slice(0, 60) : '';
  const primary = MUSCLES.find((m) => m.toLowerCase() === String(raw.primary || '').toLowerCase());
  if (!name || !primary) return null;
  const secondary = [...new Set((Array.isArray(raw.secondary) ? raw.secondary : []).map((s) => MUSCLES.find((m) => m.toLowerCase() === String(s).toLowerCase())).filter((m) => m && m !== primary))].slice(0, 3);
  const eq = typeof raw.equipment === 'string' && equipIds.includes(raw.equipment) ? raw.equipment : '';
  const note = typeof raw.note === 'string' ? raw.note.replace(/[<>]/g, '').slice(0, 200) : '';
  return { name, primary, secondary, needs: eq ? [eq] : [], note };
}

// Per muscle: when last trained, recent weekly average, and plain flags.
export function muscleStatus(sessions, exercises, today, { indirect = false } = {}) {
  const wk0 = weekStart(today);
  const weeks = [1, 2, 3, 4].map((i) => addDays(wk0, -7 * i));
  const hist = weeks.map((w) => weeklyVolume(sessions, exercises, w, { indirect }));
  const now = weeklyVolume(sessions, exercises, wk0, { indirect });
  return MUSCLES.map((m) => {
    const last = lastTrained(sessions, exercises, m, today);
    const days = last ? daysBetween(last, today) : null;
    const avg = Math.round((hist.reduce((a, h) => a + h[m], 0) / 4) * 10) / 10;
    const flags = [];
    if (days === null) flags.push('never logged');
    else if (days <= 1) flags.push('trained within the last day, still recovering');
    else if (days >= 10) flags.push(`not trained for ${days} days`);
    if (avg === 0 && days !== null && days < 28) flags.push('no sets in the previous 4 full weeks');
    return { muscle: m, lastDate: last, daysSince: days, thisWeekSets: Math.round(now[m] * 10) / 10, avgWeeklySets4w: avg, flags };
  });
}

export function coachFacts({ sessions, exercises, meals, weights, profile, today, indirect = false }) {
  const done = sessions.filter((s) => s.done && s.date <= today);
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const recent = [...done].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 4).map((s) => ({
    date: s.date,
    exercises: s.entries.map((en) => ({ name: byId.get(en.exId)?.name || 'unknown', muscle: byId.get(en.exId)?.primary || '?', workingSets: en.sets.filter(isWorking).length, topSet: en.sets.filter(isWorking).reduce((b, x) => (!b || Number(x.w) * Number(x.r) > Number(b.w) * Number(b.r) ? x : b), null) })),
  }));
  const lifts = [];
  for (const ex of exercises) { const b = bestE1rm(done, ex.id); if (b) lifts.push({ name: ex.name, muscle: ex.primary, bestE1rm: Math.round(b) }); }
  const t = (() => { try { return targets(profile); } catch (e) { return null; } })();
  const week = totals(done, meals, weights, exercises, 'week', today);
  return {
    today, daysTrainedThisWeek: week.days,
    profile: { goal: profile.goal, sex: profile.sex, age: profile.age || null, heightCm: profile.cm || null, weightKg: profile.kg || null, diet: profile.diet },
    muscles: muscleStatus(done, exercises, today, { indirect }),
    recentSessions: recent,
    topLifts: lifts.sort((a, b) => b.bestE1rm - a.bestE1rm).slice(0, 8),
    foodThisWeek: week.food, targets: t, weightTrend: week.weight,
    note: 'working sets only, warm-ups excluded; averages are over the 4 full weeks before this one',
  };
}
