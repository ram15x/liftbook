import * as C from './core.js';
import * as DB from './db.js';
import * as L from './llm.js';
import { SEED_EXERCISES, SEED_V, EQUIPMENT, PORTABLE, PRESETS } from './exercises.js';
import { quoteOfDay, randomQuote } from './quotes.js';
import { PERSONAS, persona } from './coach.js';
import { attach3D, get3D, webglSupported } from './body3d.js';
import { Cloud, recoveryFromHash } from './sync.js';
import * as Y from './sync-core.js';
import { bodySvg, FULL_VIEWBOX, VIEW_MUSCLES } from './body.js';

const KEY = 'liftbook.v1'; // legacy localStorage key (v1 data is migrated into IndexedDB)
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
const today = () => C.ymd(new Date());
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const num = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : NaN; };

// ---------- state ----------
function blank() {
  return {
    v: 1,
    settings: { unit: 'kg', indirect: false, lo: 10, hi: 20, autoRest: 90 },
    exercises: SEED_EXERCISES.map((e) => ({ ...e, secondary: [...e.secondary], needs: [...e.needs] })),
    seedV: SEED_V,
    gyms: [{ id: 'g1', name: 'My gym', equip: EQUIPMENT.map((e) => e.id) }],
    gymId: 'g1',
    templates: [],
    schedule: [null, null, null, null, null, null, null],
    sessions: [],
    activeId: null,
    meals: [],
    weights: [],
    foods: [],
    profile: { sex: 'm', age: '', cm: '', kg: '', activity: 'light', goal: 'maintain', proteinPerKg: 1.8, diet: 'non-vegetarian', meals: 4, cuisine: 'South Indian', notes: '' },
    plan: null,
    ai: { provider: 'openrouter', key: '', visionModel: '', textModel: '', groqKey: '', groqVision: '', groqText: '', persona: 'ram' },
  };
}
function merge(raw) {
  const b = blank();
  const { dropped, ...d } = C.sanitize(raw && typeof raw === 'object' ? raw : {});
  merge.dropped = dropped;
  const prevSeed = d.seedV ?? 1;
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const out = { ...b, ...d, settings: { ...b.settings, ...obj(d.settings) }, profile: { ...b.profile, ...obj(d.profile) }, ai: { ...b.ai, ...obj(d.ai) } };
  for (const k of ['sessions', 'templates', 'meals', 'weights', 'foods']) if (!Array.isArray(out[k])) out[k] = [];
  if (!Array.isArray(out.exercises) || !out.exercises.length) out.exercises = b.exercises;
  if (!Array.isArray(out.schedule) || out.schedule.length !== 7) out.schedule = b.schedule;
  out.weights = out.weights.map((w) => ({ ...w, id: w.id || w.date }));
  // Exercise library upgrade: add new seed exercises once, and give old ones their equipment needs.
  if (prevSeed < SEED_V) {
    for (const se of SEED_EXERCISES) {
      const ex = out.exercises.find((e) => e.id === se.id);
      if (!ex) out.exercises.push({ ...se, secondary: [...se.secondary], needs: [...se.needs] });
      else if (!ex.needs) ex.needs = [...se.needs];
    }
  }
  out.seedV = SEED_V;
  for (const e of out.exercises) if (!Array.isArray(e.needs)) e.needs = [];
  // Gyms: at least one, and a valid current gym. A new gym starts with everything ticked.
  if (!Array.isArray(out.gyms) || !out.gyms.length) out.gyms = b.gyms;
  if (!out.gyms.some((g) => g.id === out.gymId)) out.gymId = out.gyms[0].id;
  // v1/v2 had an "open workout" state. Every logged exercise is now saved immediately, so close any.
  out.sessions = out.sessions.map((s) => (s.done ? s : { ...s, done: true, entries: s.entries.map((en) => ({ ...en, sets: en.sets.filter((st) => Number(st.r) > 0) })).filter((en) => en.sets.length) })).filter((s) => s.entries.length);
  out.activeId = null;
  return out;
}
function legacy() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    return C.validate(d) ? null : merge(d);
  } catch (e) { return null; }
}
let S = blank();
let db = null;
const ui = { open: {}, burst: null, restTotal: 0, showAll: false, mapScope: 'week', mapView: 'front', sel: null, vb: null, tab: 'train', sub: { train: 'log', progress: 'totals', food: 'today' }, week: C.weekStart(today()), day: today(), rest: null, openHist: null, models: [], strEx: null, cards: [], drafts: {}, histN: 40, cardsDay: null, totP: 'week', totA: C.ymd(new Date()), pickMuscle: null, stale: false, auth: null, recovery: null, seedH: null, syncWas: '', coach: { busy: '', plan: null, log: [], a: '', b: '', q: '' } };

let saveT = null, dirty = false;
function save() { dirty = true; clearTimeout(saveT); saveT = setTimeout(flush, 250); cloud?.schedule(); }
async function flush() {
  if (!dirty) return;
  dirty = false;
  try { if (db) await DB.saveAll(db, S); else localStorage.setItem(KEY, JSON.stringify(S)); stamp(); }
  catch (e) { dirty = true; toast('Could not save (storage full or blocked). Export your data now.'); }
}
// Two open tabs: saving rewrites everything, so a stale tab would erase the other tab's work.
// Each save leaves a stamp; other tabs see it (storage event) and reload from the database first.
const STAMP = 'liftbook.stamp';
let myStamp = null;
function stamp() { myStamp = Math.random().toString(36).slice(2); try { localStorage.setItem(STAMP, myStamp); } catch (e) { /* private mode */ } }
async function pullIfStale() {
  let cur = null; try { cur = localStorage.getItem(STAMP); } catch (e) { return; }
  if (!cur || cur === myStamp || dirty || !db) return;
  try {
    const d = await DB.loadAll(db);
    if (dirty) return; // user edited while we were reading; keep their edit, it saves next
    const keep = S.ai;
    S = merge({ ...d.kv, sessions: d.sessions, exercises: d.exercises, templates: d.templates, meals: d.meals, weights: d.weights, foods: d.foods });
    if (!S.ai?.key && !S.ai?.groqKey) S.ai = keep;
    myStamp = cur; render();
  } catch (e) { /* keep what we have */ }
}
addEventListener('storage', (e) => { if (e.key === STAMP) pullIfStale(); });
addEventListener('focus', pullIfStale);
addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); else pullIfStale(); });

let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200);
}
const exById = (id) => S.exercises.find((e) => e.id === id);
const unit = () => S.settings.unit;
const seg = (key, cur, opts) => `<div class="seg" role="group">${opts.map(([k, l]) => `<button data-act="sub" data-k="${key}" data-v="${k}" aria-pressed="${cur === k}">${l}</button>`).join('')}</div>`;
const mealNow = () => { const h = new Date().getHours(); return h < 11 ? 'Breakfast' : h < 16 ? 'Lunch' : h < 19 ? 'Snack' : 'Dinner'; };
const MEALS = ['Breakfast', 'Lunch', 'Snack', 'Dinner'];

// ---------- Train: log one exercise at a time ----------
const gym = () => S.gyms.find((g) => g.id === S.gymId) || S.gyms[0];
const equipSet = () => new Set(gym().equip);
const todaySession = () => S.sessions.find((s) => s.date === today() && s.gymId === S.gymId);
const dayTemplate = () => S.templates.find((x) => x.id === S.schedule[(new Date().getDay() + 6) % 7]) || null;
const fmtSets = (sets) => sets.map((s) => `${s.warm ? '(W) ' : ''}${s.w === '' || s.w == null ? '–' : s.w}×${s.r}`).join('  ');
const scopeFor = (exId) => C.forExercise(S.sessions, exById(exId), S.gymId, PORTABLE);
function recentMap() {
  const m = new Map();
  for (const s of S.sessions) for (const en of s.entries) if ((m.get(en.exId) || '') < s.date) m.set(en.exId, s.date);
  return m;
}

// ---- inline workout: exercise cards, tick each set when done ----
const entryAt = (ei) => (ei === '' || ei == null ? null : todaySession()?.entries[+ei] || null);
const lastBefore = (exId) => C.lastPerformance(scopeFor(exId).filter((x) => x.date !== today()), exId);
function lastRows(exId) {
  const l = lastBefore(exId);
  return l ? l.sets.map((x) => ({ w: String(x.w ?? ''), r: String(x.r), warm: false })) : [{ w: '', r: '', warm: false }];
}
function cardList() {
  const ts = todaySession();
  const list = (ts?.entries || []).map((en, ei) => ({ exId: en.exId, ei }));
  for (const id of ui.cards) if (!list.some((c) => c.exId === id)) list.push({ exId: id, ei: null });
  return list;
}
function addCard(id) {
  if (!exById(id)) return;
  const ts = todaySession(), has = ts?.entries.some((e) => e.exId === id);
  if (!has && !ui.cards.includes(id)) { ui.cards.push(id); ui.drafts[id] = lastRows(id); }
  else if (!ui.drafts[id]) ui.drafts[id] = [];
  ui.focusCard = id; ui.tab = 'train'; ui.sub.train = 'log'; render();
}
function parseRow(st) {
  const r = num(st.r), blankW = String(st.w ?? '').trim() === '', w = blankW ? 0 : num(st.w);
  if (!(Number.isFinite(r) && r >= 1 && r <= 100)) return { err: 'Reps: 1 to 100' };
  if (!(Number.isFinite(w) && w >= 0 && w <= 1000)) return { err: `Weight: 0 to 1000 ${unit()}` };
  return { set: { w: blankW ? '' : String(w), r: String(Math.round(r)), warm: !!st.warm } };
}
function dropEmpty(ei) {
  const ts = todaySession(); if (!ts) return;
  if (!ts.entries[ei]?.sets.length) ts.entries.splice(ei, 1);
  if (!ts.entries.length) S.sessions = S.sessions.filter((x) => x.id !== ts.id);
}
function commitDraft(exId, ei, di) {
  const row = (ui.drafts[exId] || [])[di]; if (!row) return false;
  const p = parseRow(row);
  if (p.err) { toast(p.err); return false; }
  const before = C.bestE1rm(scopeFor(exId), exId);
  if (entryAt(ei)) entryAt(ei).sets.push(p.set);
  else C.appendEntry(S.sessions, { date: today(), gymId: S.gymId, name: dayTemplate()?.name || 'Workout', now: Date.now(), id: uid() }, { id: uid(), exId, sets: [p.set] });
  ui.drafts[exId].splice(di, 1);
  const now = C.isWorking(p.set) ? C.e1rm(p.set.w, p.set.r) : 0;
  if (S.settings.autoRest > 0) startRest(S.settings.autoRest);
  ui.burst = { ex: exId, i: Math.max(0, ((todaySession()?.entries.find((x) => x.exId === exId))?.sets.length || 1) - 1) }; setTimeout(() => { ui.burst = null; }, 900); buzz(18);
  save();
  if (before > 0 && now > before) celebrate('New best', exById(exId)?.name ?? 'this lift');
  return true;
}
function setRow(exId, ei, kind, i, st, n) {
  const done = kind === 's', at = `data-ex="${esc(exId)}" data-ei="${ei ?? ''}" data-k="${kind}" data-i="${i}"`;
  const burst = done && ui.burst && ui.burst.ex === exId && ui.burst.i === i;
  return `<div class="srow ${done ? 'done' : ''}${burst ? ' burst' : ''}"><span class="n">${n}</span>
    <input class="${st.warm ? 'warm-row' : ''}" inputmode="decimal" data-cf="w" ${at} value="${esc(st.w)}" placeholder="${unit()}" aria-label="Weight, set ${n}">
    <input class="${st.warm ? 'warm-row' : ''}" inputmode="numeric" data-cf="r" ${at} value="${esc(st.r)}" placeholder="reps" aria-label="Reps, set ${n}">
    <button class="wbtn" aria-pressed="${!!st.warm}" data-act="cwarm" ${at} aria-label="Warm-up set ${n}">W</button>
    <button class="tick" aria-pressed="${done}" data-act="ctick" ${at} aria-label="${done ? 'Undo set ' : 'Complete set '}${n}">✓</button>
    <button class="x" data-act="cdel" ${at} aria-label="Delete set ${n}">−</button></div>`;
}
function cardHtml(c) {
  const ex = exById(c.exId), en = entryAt(c.ei), saved = en ? en.sets : [], drafts = ui.drafts[c.exId] || [];
  const last = lastBefore(c.exId), name = ex?.name ?? 'Deleted exercise';
  const rows = [...saved.map((st, i) => setRow(c.exId, c.ei, 's', i, st, i + 1)), ...drafts.map((st, i) => setRow(c.exId, c.ei, 'd', i, st, saved.length + i + 1))].join('');
  return `<div class="card ex" data-card="${esc(c.exId)}"><div class="row sp"><div class="grow"><b>${esc(name)}</b>
    <div class="mute small">${esc(ex?.primary ?? '')}${last ? ` · Last ${esc(fmtSets(last.sets))}` : ' · First time'}</div></div>
    <button class="x" data-act="cremove" data-ex="${esc(c.exId)}" data-ei="${c.ei ?? ''}" aria-label="Remove ${esc(name)}">✕</button></div>
    <div class="srows">${rows || '<div class="mute small" style="padding:6px 0">No sets yet.</div>'}</div>
    <div class="row"><button class="btn sm" data-act="cadd" data-ex="${esc(c.exId)}" data-ei="${c.ei ?? ''}">+ Set</button>
    <span class="mute small grow" style="text-align:right">${saved.filter(C.isWorking).length} done</span></div></div>`;
}

function viewLog() {
  if (ui.cardsDay !== today()) { ui.cardsDay = today(); ui.cards = []; ui.drafts = {}; }
  const ts = todaySession(), t = dayTemplate(), eq = equipSet();
  if (ts) ui.cards = ui.cards.filter((id) => !ts.entries.some((e) => e.exId === id));
  const cards = cardList(), onPage = new Set(cards.map((c) => c.exId));
  const ws = C.weekStart(today()), days = Array.from({ length: 7 }, (_, i) => C.addDays(ws, i));
  const inWeek = S.sessions.filter((x) => x.date >= days[0] && x.date <= days[6]);
  const wk = C.totals(S.sessions, [], [], S.exercises, 'week', today()), dy = C.totals(S.sessions, [], [], S.exercises, 'day', today());
  const strip = `<div class="wk" aria-label="This week">${days.map((dt, i) => `<div class="${dt === today() ? 'now' : ''}"><small>${DAYS[i][0]}</small><i class="${inWeek.some((x) => x.date === dt) ? 'on' : ''}"></i></div>`).join('')}</div>
    <div class="mute small" style="margin:-4px 0 10px">This week: ${wk.days} workout day${wk.days === 1 ? '' : 's'}, ${wk.sets} set${wk.sets === 1 ? '' : 's'}.</div>`;
  const cutoff = C.ymd(new Date(Date.now() - 60 * 86400000)), cnt = new Map();
  for (const x of S.sessions) if (x.date >= cutoff) for (const en of x.entries) cnt.set(en.exId, (cnt.get(en.exId) || 0) + 1);
  const quick = [...cnt].filter(([id]) => exById(id) && !onPage.has(id) && C.exAvailable(exById(id), eq)).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id]) => id);
  const tplN = t ? t.ex.filter((id) => exById(id)).length : 0;
  return `<div class="cols"><div class="col">
    ${!S.sessions.length && !localStorage.getItem('liftbook.hint') ? `<div class="card hint"><div class="row sp"><b>Start here</b><button class="btn sm" data-act="hintx">Got it</button></div><ol><li>Tap <b>Add exercise</b> and pick what you are doing.</li><li>Enter weight and reps, then tick each set when it's done.</li><li>Check <b>Progress</b> to see how you are improving.</li></ol></div>` : ''}
    ${strip}
    ${S.gyms.length > 1 ? `<div class="row" style="margin-bottom:10px"><label class="mute small" for="gymsel">Gym</label><select id="gymsel" class="grow" data-act="gymsel" aria-label="Gym">${S.gyms.map((g) => opt(g.id, S.gymId, esc(g.name))).join('')}</select></div>` : ''}
    <button class="btn pri block" data-act="pick">+ Add exercise</button>
    ${t && !cards.length && tplN ? `<button class="btn block" style="margin-top:8px" data-act="starttpl">Start today's plan: ${esc(t.name)} (${tplN} exercises)</button>` : ''}
    ${quick.length ? `<div class="mute small" style="margin:12px 0 4px">Your usual</div><div class="chips qk">${quick.map((id) => `<button class="chip" data-act="logex" data-id="${id}">${esc(exById(id).name)}</button>`).join('')}</div>` : ''}
    <details class="fold" data-k="rest" ${ui.open.rest ? 'open' : ''}><summary><span><b>Rest timer</b><small>Start one by hand. It also starts when you tick a set.</small></span></summary><div class="foldbody"><div class="btns">${[60, 90, 120, 180].map((n) => `<button class="btn" data-act="rest" data-sec="${n}">${n}s</button>`).join('')}</div></div></details>
    </div><div class="col">
    <h2>Today's workout</h2>
    ${cards.length ? cards.map(cardHtml).join('') : `<div class="empty"><b>Nothing yet</b>Tap Add exercise, fill in weight and reps, then tick each set when you finish it. Ticked sets are saved.</div><p class="quote">${esc(quoteOfDay(today()))}</p>`}
    </div></div>`;
}

function openLogger(exId, edit = null) {
  const ex = exById(exId);
  let sets, prefilled = false;
  if (edit) sets = S.sessions.find((s) => s.id === edit.sid).entries[edit.ei].sets.map((x) => ({ ...x }));
  else {
    const last = C.lastPerformance(scopeFor(exId), exId);
    sets = last ? last.sets.map((x) => ({ w: x.w, r: x.r, warm: false })) : [{ w: '', r: '', warm: false }];
    prefilled = !!last;
  }
  ui.draft = { exId, sets, edit, prefilled, name: ex?.name }; ui.dfocus = null;
  renderLogger();
}
const stepSize = () => (unit() === 'kg' ? 2.5 : 5);
const stepTarget = () => Math.min(ui.dfocus ?? ui.draft.sets.length - 1, ui.draft.sets.length - 1);
function stepSet(f, dir) {
  const sets = ui.draft.sets, i = stepTarget();
  const cur = num(sets[i][f]), prev = i > 0 ? num(sets[i - 1][f]) : NaN;
  const base = Number.isFinite(cur) ? cur : Number.isFinite(prev) ? prev : 0;
  const step = f === 'w' ? stepSize() : 1, max = f === 'w' ? 1000 : 100;
  const v = Math.min(max, Math.max(0, Math.round((base + dir * step) * 10) / 10));
  sets[i][f] = String(v);
  renderLogger();
}
function renderLogger() {
  const d = ui.draft;
  const last = d.edit ? null : C.lastPerformance(scopeFor(d.exId), d.exId);
  openOverlay(`<div class="row sp"><b>${esc(d.name ?? 'Exercise')}</b><button class="btn sm" data-act="dcancel">Cancel</button></div>
    ${last ? `<div class="last" style="margin:0">Last (${last.date}): ${esc(fmtSets(last.sets))}</div>` : ''}
    ${d.prefilled ? '<div class="mute small">Pre-filled from last time. Change what was different.</div>' : ''}
    <div class="list"><div class="sets"><span class="h">#</span><span class="h">${unit()}</span><span class="h">reps</span><span class="h">warm</span><span></span>
      ${d.sets.map((st, si) => `<span class="n">${si + 1}</span>
        <input class="${st.warm ? 'warm-row' : ''}" inputmode="decimal" data-df="w" data-si="${si}" value="${esc(st.w)}" aria-label="Weight, set ${si + 1}">
        <input class="${st.warm ? 'warm-row' : ''}" inputmode="numeric" data-df="r" data-si="${si}" value="${esc(st.r)}" aria-label="Reps, set ${si + 1}">
        <button class="wbtn" aria-pressed="${!!st.warm}" data-act="dwarm" data-si="${si}">W</button>
        <button class="x" data-act="ddel" data-si="${si}" aria-label="Delete set ${si + 1}">−</button>`).join('')}</div>
      <div class="row" style="margin-top:8px"><button class="btn sm" data-act="dadd">+ Set</button><span class="mute small grow" style="text-align:right">Adjust set ${stepTarget() + 1}</span></div>
      <div class="step"><span>${unit()}</span><button class="btn" data-act="dstep" data-f="w" data-d="-1" aria-label="Weight down">−${stepSize()}</button><button class="btn" data-act="dstep" data-f="w" data-d="1" aria-label="Weight up">+${stepSize()}</button>
      <span>reps</span><button class="btn" data-act="dstep" data-f="r" data-d="-1" aria-label="Reps down">−1</button><button class="btn" data-act="dstep" data-f="r" data-d="1" aria-label="Reps up">+1</button></div></div>
    <div class="row"><button class="btn grow" data-act="rest" data-sec="90">Rest 90s</button><button class="btn pri grow" data-act="dsave">Save</button></div>
    ${d.edit ? '<button class="btn ghost danger" data-act="entrydel">Delete this exercise entry</button>' : ''}`);
}

function viewHistory() {
  const done = S.sessions.filter((s) => s.done).sort((a, b) => (a.date === b.date ? b.startedAt - a.startedAt : a.date < b.date ? 1 : -1));
  if (!done.length) return `<div class="empty"><b>Nothing here yet</b>Logged exercises show up here.</div>`;
  const shown = done.slice(0, ui.histN);
  return '<div class="cards2">' + shown.map((s) => {
    const open = ui.openHist === s.id;
    const n = s.entries.reduce((a, en) => a + en.sets.filter(C.isWorking).length, 0);
    const g = S.gyms.find((x) => x.id === s.gymId);
    const muscles = [...new Set(s.entries.map((en) => exById(en.exId)?.primary).filter(Boolean))].slice(0, 3).join(' · ');
    const title = s.name && s.name !== 'Workout' ? `${s.name}${muscles ? ' · ' + muscles : ''}` : muscles || 'Workout';
    const dt = C.parseYmd(s.date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    return `<div class="card"><button class="item" style="border:0;padding:0" data-act="hist" data-id="${s.id}">
      <span><b>${esc(title)}</b><br><small>${dt}${g && S.gyms.length > 1 ? ` · ${esc(g.name)}` : ''} · ${n} set${n === 1 ? '' : 's'} · ${Math.round(C.sessionLoad(s)).toLocaleString()} ${unit()}</small></span><span>${open ? '▴' : '▾'}</span></button>
      ${open ? `<div style="margin-top:8px">${s.entries.map((en, ei) => `<div class="row sp small" style="margin:6px 0"><span><b>${esc(exById(en.exId)?.name ?? 'Deleted exercise')}</b><br><span class="mute">${esc(fmtSets(en.sets))}</span></span><button class="btn sm" data-act="entryedit" data-sid="${s.id}" data-ei="${ei}">Edit</button></div>`).join('')}
      <button class="btn sm danger" style="margin-top:6px" data-act="delsess" data-id="${s.id}">Delete whole day</button></div>` : ''}</div>`;
  }).join('') + '</div>' + (done.length > shown.length ? `<button class="btn block" data-act="histmore">Show older workouts (${done.length - shown.length} more)</button>` : '');
}

function viewTrain() {
  return `${seg('train', ui.sub.train, [['log', 'Workout'], ['history', 'History']])}${ui.sub.train === 'program' ? `<button class="btn sm" data-act="sub" data-k="train" data-v="log" style="margin-bottom:10px">‹ Back to workout</button>` : ''}${ui.sub.train === 'log' ? viewLog() : ui.sub.train === 'program' ? viewSplit() : viewHistory()}`;
}

// ---------- Charts ----------
function lineChart(series, { w = 340, h = 150 } = {}) {
  const all = series.flatMap((s) => s.pts);
  if (!all.length) return '';
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y0 === y1) { y0 -= 1; y1 += 1; }
  const pad = (y1 - y0) * 0.12; y0 -= pad; y1 += pad;
  const L_ = 34, R_ = 8, T_ = 8, B_ = 18;
  const X = (x) => L_ + (x1 === x0 ? (w - L_ - R_) / 2 : ((x - x0) / (x1 - x0)) * (w - L_ - R_));
  const Y = (y) => T_ + (1 - (y - y0) / (y1 - y0)) * (h - T_ - B_);
  const fmt = (v) => (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10);
  const d = (n) => new Date(n * 86400000).toISOString().slice(5, 10);
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Chart" style="width:100%;height:auto">
    <line x1="${L_}" x2="${w - R_}" y1="${Y(y0 + pad)}" y2="${Y(y0 + pad)}" style="stroke:var(--line)"/>
    <text x="2" y="${Y(y1 - pad) + 4}" style="fill:var(--mute);font-size:10px">${fmt(y1 - pad)}</text>
    <text x="2" y="${Y(y0 + pad) + 4}" style="fill:var(--mute);font-size:10px">${fmt(y0 + pad)}</text>
    <text x="${L_}" y="${h - 3}" style="fill:var(--mute);font-size:10px">${d(x0)}</text>
    <text x="${w - R_}" y="${h - 3}" text-anchor="end" style="fill:var(--mute);font-size:10px">${d(x1)}</text>
    ${series.map((s) => `${s.line ? `<polyline fill="none" style="stroke:${s.color};stroke-width:2" points="${s.pts.map((p) => `${X(p[0])},${Y(p[1])}`).join(' ')}"/>` : ''}
      ${s.dots ? s.pts.map((p) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3" style="fill:${s.color}"/>`).join('') : ''}`).join('')}</svg>`;
}
const dayNum = (s) => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };

// ---------- Progress ----------
function viewVolume() {
  const { lo, hi, indirect } = S.settings;
  const wk = ui.week, cur = C.weekStart(today());
  const v = C.weeklyVolume(S.sessions, S.exercises, wk, { indirect });
  const prev = [5, 4, 3, 2, 1, 0].map((i) => C.weeklyVolume(S.sessions, S.exercises, C.addDays(wk, -7 * i), { indirect }));
  const max = Math.max(hi * 1.5, ...Object.values(v));
  const any = Object.values(v).some((x) => x > 0);
  return `
    <div class="row sp"><button class="btn sm" data-act="wk" data-d="-1">‹ Prev</button>
      <div style="text-align:center"><b>${wk === cur ? 'This week' : wk}</b><div class="mute small">${wk} to ${C.addDays(wk, 6)}</div></div>
      <button class="btn sm" data-act="wk" data-d="1" ${wk >= cur ? 'disabled' : ''}>Next ›</button></div>
    <h2>Hard sets per muscle <span class="mute small">(teal band = your ${lo}–${hi} guide range)</span></h2>
    ${any ? '' : `<div class="empty"><b>No sets this week</b>Finish a workout and it shows up here.</div>`}
    <div class="cards2">${C.MUSCLES.map((m) => {
      const x = v[m], state = x === 0 ? '' : x < lo ? 'below' : x <= hi ? 'in range' : 'above';
      const mx = Math.max(...prev.map((p) => p[m]), 1);
      return `<div class="card mrow"><div class="top"><span class="nm">${m}</span>
        <span class="val"><b>${x % 1 ? x.toFixed(1) : x}</b> ${state ? `<span class="pill ${state === 'in range' ? 'in' : ''}">${state}</span>` : ''}</span></div>
        <div class="bar"><div class="band" style="left:${lo / max * 100}%;width:${(hi - lo) / max * 100}%"></div><div class="fill" style="width:${Math.min(x / max, 1) * 100}%"></div></div>
        <div class="row sp"><span class="mute small">last 6 weeks</span><span class="spark" aria-hidden="true">${prev.map((p, i) => `<i class="${i === 5 ? 'cur' : ''}" style="height:${Math.max(2, p[m] / mx * 22)}px"></i>`).join('')}</span></div></div>`;
    }).join('')}</div>
    <p class="mute small">Counts working sets (not warm-ups) with at least one rep${indirect ? ', plus ½ set for each secondary muscle' : ' for each exercise’s primary muscle'}. The range is a starting guide from studies on average lifters, not a target every muscle must hit, and it ignores how close to failure each set was.</p>`;
}

function viewStrength() {
  const withData = S.exercises.filter((e) => C.strengthSeries(scopeFor(e.id), e.id).length);
  if (!withData.length) return `<div class="empty"><b>No strength data yet</b>Finish a few workouts and each lift gets a trend here.</div>`;
  const id = withData.some((e) => e.id === ui.strEx) ? ui.strEx : withData[0].id;
  const ser = C.strengthSeries(scopeFor(id), id);
  const portable = C.exPortable(exById(id), PORTABLE);
  const best = Math.max(...ser.map((p) => p.e1rm));
  return `<select data-act="strex" aria-label="Exercise">${withData.map((e) => `<option value="${e.id}" ${e.id === id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
    <div class="cols"><div class="col"><div class="card" style="margin-top:12px"><div class="row sp"><b>Estimated 1RM</b><span class="mute small">best: ${best} ${unit()}</span></div>
      ${ser.length > 1 ? lineChart([{ pts: ser.map((p) => [dayNum(p.date), p.e1rm]), color: 'var(--accent)', line: true, dots: true }]) : '<div class="mute small" style="margin:8px 0">One session so far. A trend needs two.</div>'}</div>
    </div><div class="col">
    <h2 style="margin-top:12px">Recent sessions</h2>
    ${[...ser].reverse().slice(0, 8).map((p) => `<div class="card row sp"><span>${p.date}</span><span>${p.w}×${p.r}</span><b>${p.e1rm}</b>${p.e1rm === best ? '<span class="pill in">best</span>' : ''}</div>`).join('')}
    <p class="mute small">${portable ? 'Free-weight lifts are tracked across all your gyms.' : `Machine and cable weights differ between gyms, so this trend only uses <b>${esc(gym().name)}</b>.`}</p>
    <p class="mute small">e1RM uses the Epley formula on your best set each session. It drifts above about 10 reps, so use it for direction, not as a max to attempt.</p>
    </div></div>`;
}

function viewBody() {
  const t = C.weightTrend(S.weights);
  const last = [...S.weights].sort((a, b) => (a.date < b.date ? 1 : -1));
  const ser = [{ pts: S.weights.map((w) => [dayNum(w.date), +w.kg]), color: 'var(--mute)', dots: true }, { pts: t.avg.map((w) => [dayNum(w.date), w.kg]), color: 'var(--accent)', line: true }];
  return `<div class="card"><label class="mute small">Bodyweight (${unit()}) for ${today()}</label>
      <div class="row"><input type="text" inputmode="decimal" id="bw" placeholder="${last[0] ? last[0].kg : '70.5'}" aria-label="Bodyweight"><button class="btn pri" data-act="logweight">Save</button></div></div>
    ${S.weights.length ? `<div class="card"><div class="row sp"><b>Trend</b><span class="mute small">dots = weigh-ins, line = 7-day average</span></div>${lineChart(ser)}
      <div class="mute small">${t.rate == null ? 'Need 3+ weigh-ins across 7+ days for a weekly rate.' : `Rate over the last 4 weeks: <b>${t.rate > 0 ? '+' : ''}${t.rate} ${unit()}/week</b>`}</div></div>
      <h2>Recent</h2>${last.slice(0, 8).map((w) => `<div class="card row sp"><span>${w.date}</span><b>${w.kg} ${unit()}</b><button class="x" data-act="delweight" data-id="${w.id}" aria-label="Delete weigh-in">✕</button></div>`).join('')}`
      : `<div class="empty"><b>No weigh-ins yet</b>Weigh at the same time each day. One day is noise; the 7-day average is the signal.</div>`}`;
}

// ---------- Body map ----------
const LV_NAMES = ['None', 'Low', 'Below range', 'In range', 'Above range'];
const LV_COL = ['#1e2a3a', '#2f6fb5', '#2dd4bf', '#ffb02e', '#ff5d73'];
const SCOPE_NAMES = { session: 'Session', week: 'Week', month: 'Month', year: 'Year', all: 'All' };
const fmtN = (x) => (Math.round(x * 10) / 10).toString();

let _gl = null;
const webglOk = () => (_gl === null ? (_gl = webglSupported()) : _gl);
function map3dOn() { if (!webglOk()) return false; if (ui.map3d == null) { try { ui.map3d = localStorage.getItem('liftbook.map3d') !== '0'; } catch (e) { ui.map3d = true; } } return ui.map3d; }
function setMap3d(on) { ui.map3d = on; try { localStorage.setItem('liftbook.map3d', on ? '1' : '0'); } catch (e) { /* private mode */ } render(); }
async function mount3d() {
  const host = $('#b3host'); if (!host) return;
  try {
    await attach3D(host, { levels: ui.b3.levels, sel: ui.b3.sel, onSelect: (m) => { if (m) mapSelect(m); else if (ui.sel) { ui.sel = null; render(); } },
      onLost: () => { _gl = false; ui.map3d = false; toast('3D view stopped (graphics context lost). Showing 2D.'); render(); } });
    host.querySelector('.b3skel')?.remove();
  } catch (e) { console.error(e); _gl = false; ui.map3d = false; toast('3D view is not available here. Showing the 2D body.'); render(); }
}
function viewMap() {
  const { lo, hi, indirect } = S.settings, scope = ui.mapScope, td = today();
  const sv = C.scopeVolume(S.sessions, S.exercises, scope, td, { indirect });
  const levels = Object.fromEntries(C.MUSCLES.map((m) => [m, C.levelFor(sv.values[m], scope, lo, hi)]));
  const k = scope === 'session' ? 0.5 : 1;
  const use3d = map3dOn();
  ui.b3 = { levels, sel: ui.sel };
  const unitL = scope === 'session' ? 'sets' : 'sets/wk';
  return `
    <div class="row"><div class="seg sm grow" role="group" aria-label="Time scope">${C.SCOPES.map((s) => `<button data-act="mapscope" data-v="${s}" aria-pressed="${scope === s}">${SCOPE_NAMES[s]}</button>`).join('')}</div>
    ${use3d ? '' : `<button class="btn sm" style="margin-bottom:12px;white-space:nowrap" data-act="mapview" data-v="${ui.mapView === 'front' ? 'back' : 'front'}" aria-label="Show ${ui.mapView === 'front' ? 'back' : 'front'} of body">↻ ${ui.mapView === 'front' ? 'Back' : 'Front'}</button>`}</div>
    <div class="cols map"><div class="col sticky">
    <div class="mute small">${esc(sv.label)}${S.sessions.length ? '' : '. Log a workout and the map lights up.'}</div>
    <div class="holo${use3d ? ' is3d' : ''}">${use3d ? '<div class="b3host" id="b3host"><div class="skel b3skel" aria-hidden="true"></div></div>' : bodySvg(ui.mapView, levels, sv.values, ui.sel)}${ui.sel ? `<div class="cap" aria-hidden="true"><b>${ui.sel}</b> ${fmtN(sv.values[ui.sel])} ${unitL} · ${LV_NAMES[levels[ui.sel]]}</div>` : ''}</div>
    ${webglOk() ? `<div class="b3bar" role="group" aria-label="Body view">${use3d ? ['front', 'back', 'left', 'right'].map((v) => `<button class="btn sm" data-act="m3view" data-v="${v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('') + `<button class="btn sm" data-act="m3spin" aria-pressed="${get3D()?.isSpinning() ?? true}">Spin</button>` : ''}<button class="btn sm" data-act="m3mode" aria-pressed="${use3d}">${use3d ? '2D' : '3D view'}</button></div>` : ''}
    </div><div class="col">
    <div class="legend" aria-label="Colour legend">${LV_NAMES.map((n, i) => `<span><i style="background:${LV_COL[i]}"></i>${n}</span>`).join('')}</div>
    <div class="mute small">Colour = ${unitL} against your ${fmtN(lo * k)}–${fmtN(hi * k)} guide range${scope === 'session' ? ' (half the weekly range, assuming about two sessions a week)' : ''}. Low means under half of it.</div>
    <div class="mchips">${C.MUSCLES.map((m) => `<button class="mchip" data-m="${m}" aria-pressed="${ui.sel === m}"><span><i class="lv${levels[m]}i"></i> ${m}</span><b>${fmtN(sv.values[m])}</b></button>`).join('')}</div>
    ${ui.sel ? muscleCard(ui.sel, sv, scope) : '<div class="mute small">Tap a muscle on the body or in the list for details.</div>'}
    </div></div>`;
}

function muscleCard(m, sv, scope) {
  const { lo, hi, indirect } = S.settings, td = today();
  const month = C.scopeVolume(S.sessions, S.exercises, 'month', td, { indirect }).values;
  const tr = C.muscleTrend(S.sessions, S.exercises, m, S.gymId, PORTABLE, td);
  const top = C.topExercises(S.sessions, S.exercises, m, scope, td, { indirect });
  const last = C.lastTrained(S.sessions, S.exercises, m, td);
  const wk0 = C.weekStart(td);
  const weeks = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map((i) => C.weeklyVolume(S.sessions, S.exercises, C.addDays(wk0, -7 * i), { indirect })[m]);
  const mx = Math.max(...weeks, 1), v = month[m];
  const lines = [];
  lines.push(v === 0 ? 'No sets in the last 4 weeks.'
    : v < lo ? `Averaging ${fmtN(v)} sets a week over the last 4 weeks, below your ${lo}–${hi} guide range. If this muscle is a priority, adding a few hard sets a week is the usual first step.`
    : v <= hi ? `Averaging ${fmtN(v)} sets a week over the last 4 weeks, inside your ${lo}–${hi} guide range.`
    : `Averaging ${fmtN(v)} sets a week over the last 4 weeks, above your ${lo}–${hi} guide range. More is not automatically better, so watch recovery.`);
  lines.push(tr.status === 'insufficient'
    ? 'Not enough data to judge strength yet. It needs a lift for this muscle logged in 3+ sessions over at least 2 weeks, within the last 12 weeks.'
    : `Strength on ${tr.n} lift${tr.n === 1 ? '' : 's'} is ${tr.status === 'progressing' ? 'trending up' : tr.status === 'slipping' ? 'trending down' : 'about steady'} (${tr.pct > 0 ? '+' : ''}${tr.pct}% a month, estimated 1RM).${tr.status === 'slipping' ? ' That can be fatigue, a lighter week or plain noise, so check a few more sessions.' : ''}`);
  for (const n of C.balanceNotes(month)) if (n.more === m || n.less === m) lines.push(`${n.more} is getting about ${n.ratio}× the sets of ${n.less} (4-week average). Many programmes keep opposing muscles closer. Ignore this if it is deliberate.`);
  const days = last ? C.daysBetween(last, td) : null;
  return `<div class="card mcard"><div class="row sp"><h3>${m}</h3><button class="btn sm" data-act="mapreset">Back to body</button></div>
    <div class="row sp"><span class="big">${fmtN(sv.values[m])} <span class="mute small">${scope === 'session' ? 'sets' : 'sets/wk'}</span></span><span class="pill ${C.levelFor(sv.values[m], scope, lo, hi) === 3 ? 'in' : ''}">${LV_NAMES[C.levelFor(sv.values[m], scope, lo, hi)]}</span></div>
    <div class="mute small">${last ? `Last trained ${days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`} (${last})` : 'Never trained yet'}</div>
    <div class="row sp" style="margin-top:8px"><span class="mute small">last 12 weeks</span><span class="spark" aria-hidden="true">${weeks.map((x, i) => `<i class="${i === 11 ? 'cur' : ''}" style="height:${Math.max(2, x / mx * 22)}px"></i>`).join('')}</span></div>
    ${top.length ? `<div class="small" style="margin-top:6px"><span class="mute">Most sets here:</span> ${top.map((t) => `${esc(t.name)} (${fmtN(t.sets)})`).join(', ')}</div>` : ''}
    <ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    <div class="mute small" style="margin-top:6px">A guide from your own logs. It cannot see form, effort or recovery. Not medical advice.</div></div>`;
}

let vbRaf = 0;
function targetVB(svg) {
  const g = ui.sel && svg.querySelector(`[data-m="${ui.sel}"]`);
  if (!g) return [...FULL_VIEWBOX];
  const b = g.getBBox(), pad = 30;
  const w = Math.max(b.width + pad * 2, 130), h = Math.max(b.height + pad * 2, 150);
  return [b.x + b.width / 2 - w / 2, b.y + b.height / 2 - h / 2, w, h].map((x) => Math.round(x * 10) / 10);
}
function mapAfterRender() {
  if ($('#b3host')) { mount3d(); return; }
  const svg = $('#body');
  if (!svg) return;
  const to = targetVB(svg), from = ui.vb || to;
  svg.setAttribute('viewBox', from.join(' '));
  cancelAnimationFrame(vbRaf);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || from.every((x, i) => x === to[i])) { svg.setAttribute('viewBox', to.join(' ')); ui.vb = to; return; }
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 380), e = 1 - (1 - k) ** 3;
    const v = from.map((x, i) => x + (to[i] - x) * e);
    svg.setAttribute('viewBox', v.join(' ')); ui.vb = k < 1 ? v : to;
    if (k < 1) vbRaf = requestAnimationFrame(step);
  };
  vbRaf = requestAnimationFrame(step);
}
function mapSelect(m) {
  if (!VIEW_MUSCLES[ui.mapView].has(m)) ui.mapView = VIEW_MUSCLES.front.has(m) ? 'front' : 'back';
  ui.sel = m; render();
}

function viewProgress() {
  return `${seg('progress', ui.sub.progress, [['totals', 'Summary'], ['map', 'Muscles'], ['volume', 'Volume'], ['strength', 'Strength'], ['weight', 'Body']])}${{ totals: viewTotals, map: viewMap, volume: viewVolume, strength: viewStrength, weight: viewBody }[ui.sub.progress]()}`;
}

// ---------- Totals: day, week, month, year, all ----------
const fmtDay = (ymd, o = { weekday: 'short', day: 'numeric', month: 'short' }) => C.parseYmd(ymd).toLocaleDateString('en-GB', o);
function periodLabel(t) {
  const cur = C.periodRange(t.period, today());
  if (t.period === 'all') return 'All time';
  if (t.start === cur[0]) return { day: 'Today', week: 'This week', month: 'This month', year: 'This year' }[t.period];
  if (t.period === 'day') return fmtDay(t.start, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (t.period === 'week') return `${fmtDay(t.start)} – ${fmtDay(t.end)}`;
  if (t.period === 'month') return fmtDay(t.start, { month: 'long', year: 'numeric' });
  return t.start.slice(0, 4);
}
function vbars(t) {
  const rows = t.period === 'all' ? t.breakdown.slice(-24) : t.breakdown;
  const max = Math.max(1, ...rows.map((r) => r.volume));
  const lab = (k) => (t.period === 'week' ? DAYS[(C.parseYmd(k).getDay() + 6) % 7][0] : t.period === 'month' ? String(+k.slice(8)) : fmtDay(k + '-01', { month: 'short' })[0]);
  return `<div class="vbars" role="img" aria-label="Volume per ${t.period === 'week' || t.period === 'month' ? 'day' : 'month'}">${rows.map((r) => `<div class="vb" title="${esc(r.key)}: ${r.sets} sets, ${r.volume.toLocaleString()} ${unit()}"><i style="height:${Math.max(r.volume ? 6 : 0, r.volume / max * 100)}%"></i><span>${esc(lab(r.key))}</span></div>`).join('')}</div>`;
}
function viewTotals() {
  const p = ui.totP, t = C.totals(S.sessions, S.meals, S.weights, S.exercises, p, ui.totA);
  const isCur = p === 'all' || t.start === C.periodRange(p, today())[0];
  const empty = !t.sets && !t.food.days && !t.weight.n;
  const tile = (v, l) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`;
  const muscles = Object.entries(t.byMuscle).sort((a, b) => b[1] - a[1]), mmax = Math.max(1, ...muscles.map((m) => m[1]));
  const exRows = Object.values(t.byExercise).sort((a, b) => b.volume - a.volume).slice(0, 8);
  return `<div class="seg sm" role="group" aria-label="Period">${C.PERIODS.map((x) => `<button data-act="totp" data-v="${x}" aria-pressed="${p === x}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}</div>
    ${p === 'all' ? '' : `<div class="row sp"><button class="btn sm" data-act="totd" data-d="-1" aria-label="Previous ${p}">‹ Prev</button>
      <div style="text-align:center"><b>${esc(periodLabel(t))}</b>${isCur ? '' : ' <button class="btn sm" data-act="totnow">Now</button>'}</div>
      <button class="btn sm" data-act="totd" data-d="1" ${isCur || t.start > today() ? 'disabled' : ''} aria-label="Next ${p}">Next ›</button></div>`}
    ${empty ? `<div class="empty"><b>Nothing in this ${p === 'all' ? 'log' : p}</b>Log a workout, a meal or your weight and the totals appear here.</div>` : `
    <div class="cols"><div class="col">
      <h2>Training</h2>
      <div class="stats">${tile(t.days, t.days === 1 ? 'training day' : 'training days')}${tile(t.sets.toLocaleString(), 'sets done')}${tile(t.reps.toLocaleString(), 'reps')}${tile(t.volume.toLocaleString(), `${unit()} lifted`)}</div>
      ${t.topLift ? `<div class="card" style="margin-top:10px"><span class="mute small">Best estimated 1RM</span><div><b>${esc(t.topLift.name)}</b> ${fmtN(Math.round(t.topLift.e1rm * 10) / 10)} ${unit()} <span class="mute small">(from ${fmtN(t.topLift.w)} × ${t.topLift.r})</span></div></div>` : ''}
      <h2>Food</h2>
      ${t.food.days ? `<div class="stats">${tile(t.food.avgKcal.toLocaleString(), `kcal per logged day`)}${tile(t.food.avgP, 'g protein per day')}${tile(t.food.kcal.toLocaleString(), `kcal total, ${t.food.days} day${t.food.days === 1 ? '' : 's'}`)}</div>` : '<div class="mute small">No food logged in this period.</div>'}
      <h2>Body</h2>
      ${t.weight.n ? `<div class="stats">${tile(`${fmtN(t.weight.last)} ${unit()}`, 'latest weigh-in')}${t.weight.delta === null ? '' : tile(`${t.weight.delta > 0 ? '+' : ''}${fmtN(t.weight.delta)}`, `${unit()} over the period`)}</div>` : '<div class="mute small">No weigh-ins in this period.</div>'}
    </div><div class="col">
      ${t.sets ? `<h2>${p === 'day' ? 'By exercise' : p === 'year' || p === 'all' ? 'Volume by month' : 'Volume by day'}</h2>
      ${p === 'day' ? `<div class="card">${t.breakdown.map((r) => `<div class="row sp small" style="margin:6px 0"><span>${esc(r.key)}</span><span class="mute">${r.sets} set${r.sets === 1 ? '' : 's'} · ${r.volume.toLocaleString()} ${unit()}</span></div>`).join('')}</div>` : `<div class="card">${vbars(t)}</div>`}
      <h2>Sets by muscle</h2><div class="card">${muscles.map(([m, n]) => `<div class="mbar"><span>${m}</span><div class="bar"><div class="fill" style="width:${n / mmax * 100}%"></div></div><b>${n}</b></div>`).join('')}</div>
      ${p !== 'day' && exRows.length ? `<h2>Top exercises by volume</h2><div class="card">${exRows.map((r) => `<div class="row sp small" style="margin:6px 0"><span>${esc(r.name)}</span><span class="mute">${r.sets} set${r.sets === 1 ? '' : 's'} · ${Math.round(r.volume).toLocaleString()} ${unit()}</span></div>`).join('')}</div>` : ''}` : ''}
    </div></div>`}
    <p class="mute small">Counts working sets only, not warm-ups. Volume is weight × reps summed over the period.</p>`;
}

// ---------- Food ----------
const bar = (label, v, goal, unitS, extra = '') => {
  const pct = goal ? Math.min(v / goal, 1) * 100 : 0;
  return `<div style="margin:8px 0"><div class="row sp"><span>${label}</span><span class="small"><b>${v}</b>${goal ? ` / ${goal}` : ''} ${unitS} ${goal && v > goal * 1.05 ? '<span class="pill">over</span>' : ''}${extra}</span></div>
    <div class="bar"><div class="fill" style="width:${pct}%"></div></div></div>`;
};
function viewFood() {
  return `${seg('food', ui.sub.food, [['today', 'Today'], ['targets', 'Targets']])}${ui.sub.food === 'targets' ? viewDiet() : viewFoodToday()}`;
}
function viewFoodToday() {
  const t = C.targets(S.profile), sum = C.sumMeals(S.meals, ui.day);
  const rows = S.meals.filter((m) => m.date === ui.day).sort((a, b) => (a.at || 0) - (b.at || 0));
  return `<div class="cols"><div class="col">
    <div class="row sp"><button class="btn sm" data-act="day" data-d="-1">‹</button>
      <div style="text-align:center"><b>${ui.day === today() ? 'Today' : ui.day}</b></div>
      <button class="btn sm" data-act="day" data-d="1" ${ui.day >= today() ? 'disabled' : ''}>›</button></div>
    <div class="card" style="margin-top:10px">
      ${bar('Calories', sum.kcal, t?.kcal, 'kcal')}${bar('Protein', sum.p, t?.protein, 'g')}${bar('Carbs', sum.c, t?.carbs, 'g')}${bar('Fat', sum.f, t?.fat, 'g')}
      ${t ? '' : `<div class="mute small">No targets yet. <button class="btn sm" data-act="goto" data-tab="food" data-sub="targets">Set up your targets</button></div>`}</div>
    <button class="btn pri block" data-act="addfood">+ Add food</button>
    <p class="mute small">Photo and text numbers are model estimates, and portion size is the weakest part. Tap an entry to correct the grams.</p>
    </div><div class="col">
    <h2>Eaten</h2>
    ${rows.length ? rows.map((m) => `<div class="card"><button class="item" style="border:0;padding:0" data-act="editmeal" data-id="${m.id}">
      <span><b>${esc(m.name)}</b> ${m.est ? '<span class="pill">est.</span>' : ''}<br><small>${esc(m.meal)} · ${m.grams} g · ${m.kcal} kcal · P ${m.p} · C ${m.c} · F ${m.f}</small></span></button></div>`).join('')
      : `<div class="empty"><b>Nothing logged</b>Add a photo, describe a meal, scan a barcode, or enter it by hand.</div>`}
    </div></div>`;
}

function aiCfg() {
  const a = S.ai, g = a.provider === 'groq';
  return { provider: g ? 'groq' : 'openrouter', name: g ? 'Groq' : 'OpenRouter', key: g ? a.groqKey : a.key, vision: g ? a.groqVision : a.visionModel, text: g ? (a.groqText || a.groqVision) : (a.textModel || a.visionModel) };
}
const aiArgs = (kind) => { const c = aiCfg(); return { provider: c.provider, key: c.key, model: kind === 'vision' ? c.vision : c.text }; };
function aiReady(kind) {
  const c = aiCfg(), m = kind === 'vision' ? c.vision : c.text;
  if (!c.key || !m) { toast(`Add your ${c.name} key and a model first (More → AI features).`); closeOverlay(); ui.tab = 'more'; ui.open.ai = true; render(); return null; }
  return m;
}
const AI_WARN = '<div class="aiwarn" role="note"><b>AI-generated.</b> It can be wrong or out of date. Check the numbers yourself. This is not medical advice.</div>';

function openAddFood() {
  openOverlay(`<div class="row sp"><b>Add food</b><button class="btn sm" data-act="closeov">Close</button></div>
    <div class="grid2">
      <button class="btn" data-act="foodphoto">📷 Photo</button><button class="btn" data-act="fooddesc">✍️ Describe</button>
      <button class="btn" data-act="foodcode">▦ Barcode</button><button class="btn" data-act="foodman">⌨ Manual</button></div>
    <input type="file" id="photo" accept="image/*" capture="environment" hidden>
    <input type="search" id="fq" placeholder="Search my foods" aria-label="Search my foods">
    <div class="list" id="flist">${foodList('')}</div><div id="fslot"></div>`);
}
function foodList(q) {
  q = q.trim().toLowerCase();
  const list = S.foods.filter((f) => !q || f.name.toLowerCase().includes(q)).sort((a, b) => (b.used || 0) - (a.used || 0));
  return list.map((f) => `<button class="item" data-act="usefood" data-id="${f.id}"><span>${esc(f.name)}</span><small>${f.per100.kcal} kcal/100g</small></button>`).join('')
    || `<div class="empty">${S.foods.length ? 'No match.' : 'Foods you add are saved here for next time.'}</div>`;
}
function busy(msg) {
  ui.abort = new AbortController();
  openOverlay(`<div class="empty"><b>${esc(msg)}</b><div class="mute small">Free models can take 10–30 seconds.</div></div><button class="btn" data-act="cancelai">Cancel</button>`);
}
async function runAI(label, fn) {
  busy(label);
  try { const r = await fn(); if (ui.abort?.signal.aborted) return null; return r; }
  catch (e) { if (e.name === 'AbortError' || ui.abort?.signal.aborted) return null; closeOverlay(); toast(e.message); return null; }
}

function showReview(items, src, dropped = 0) {
  ui.review = { src, meal: mealNow(), dropped, items: items.map((x) => ({ ...x, perG: x.grams > 0 ? { kcal: x.kcal / x.grams, p: x.p / x.grams, c: x.c / x.grams, f: x.f / x.grams } : null })) };
  renderReview();
}
function renderReview() {
  const r = ui.review;
  openOverlay(`<div class="row sp"><b>Check these before adding</b><button class="btn sm" data-act="closeov">Cancel</button></div>
    <div class="mute small">Estimates. Fix names and grams; macros rescale with grams.${r.dropped ? ` ${r.dropped} unreadable item(s) were dropped.` : ''}</div>
    <div class="list">${r.items.map((x, i) => `<div class="card rv" data-i="${i}">
      <div class="row"><input type="text" data-rv="${i}:name" value="${esc(x.name)}" aria-label="Name"><button class="x" data-act="rvdel" data-i="${i}" aria-label="Remove">✕</button></div>
      ${x.inconsistent ? '<div class="small" style="color:var(--bad)">Calories do not match the macros. Check this one.</div>' : ''}
      <div class="grid5"><label>g<input inputmode="decimal" data-rv="${i}:grams" value="${x.grams}"></label><label>kcal<input inputmode="decimal" data-rv="${i}:kcal" value="${x.kcal}"></label>
      <label>P<input inputmode="decimal" data-rv="${i}:p" value="${x.p}"></label><label>C<input inputmode="decimal" data-rv="${i}:c" value="${x.c}"></label><label>F<input inputmode="decimal" data-rv="${i}:f" value="${x.f}"></label></div></div>`).join('') || '<div class="empty">Nothing left.</div>'}</div>
    <div class="row"><select id="rvmeal" aria-label="Meal">${MEALS.map((m) => `<option ${m === r.meal ? 'selected' : ''}>${m}</option>`).join('')}</select>
    <button class="btn pri" data-act="rvadd" ${r.items.length ? '' : 'disabled'}>Add to ${ui.day === today() ? 'today' : ui.day}</button></div>`);
}

function addMeal({ name, grams, kcal, p, c, f, src, meal }) {
  const e = { id: uid(), date: ui.day, meal: meal || mealNow(), name, grams: Math.round(grams), kcal: Math.round(kcal), p: Math.round(p * 10) / 10, c: Math.round(c * 10) / 10, f: Math.round(f * 10) / 10, src, est: src === 'photo' || src === 'text' || src === 'plan', at: Date.now() };
  S.meals.push(e);
  const per = C.per100From(e);
  if (per) {
    const k = S.foods.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (k) { k.per100 = per; k.used = (k.used || 0) + 1; } else S.foods.push({ id: uid(), name, per100: per, used: 1 });
  }
  return e;
}

function openDescribe() {
  openOverlay(`<div class="row sp"><b>Describe what you ate</b><button class="btn sm" data-act="closeov">Cancel</button></div>
    <textarea id="desc" rows="4" placeholder="2 rotis, 1 bowl sambar, 150 g chicken curry, 1 boiled egg" aria-label="What you ate"></textarea>
    <div class="mute small">Give weights where you know them. The model estimates the rest.</div>
    <button class="btn pri block" data-act="descgo">Estimate</button>`);
}
function openManual() {
  openOverlay(`<div class="row sp"><b>Enter by hand</b><button class="btn sm" data-act="closeov">Cancel</button></div>
    <input type="text" id="mn" placeholder="Food name" aria-label="Food name">
    <div class="grid5"><label>g<input inputmode="decimal" id="mg"></label><label>kcal<input inputmode="decimal" id="mk"></label><label>P<input inputmode="decimal" id="mp"></label><label>C<input inputmode="decimal" id="mc"></label><label>F<input inputmode="decimal" id="mf"></label></div>
    <div class="mute small">Values for the whole portion you ate. P, C, F in grams. Blank counts as 0.</div>
    <button class="btn pri block" data-act="mangosave">Add</button>`);
}
function openBarcode(state = {}) {
  const b = ui.bc;
  openOverlay(`<div class="row sp"><b>Barcode</b><button class="btn sm" data-act="closeov">Cancel</button></div>
    <div class="row"><input type="text" id="bcn" inputmode="numeric" placeholder="Barcode digits" value="${esc(state.code || '')}" aria-label="Barcode"><button class="btn" data-act="bclook">Look up</button></div>
    ${'BarcodeDetector' in window ? '<button class="btn block" data-act="bcscan">Scan with camera</button>' : '<div class="mute small">Camera scanning is not supported in this browser, so type the number under the barcode.</div>'}
    <div id="bcres">${b ? bcResult() : ''}</div>`);
}
function bcResult() {
  const b = ui.bc;
  return `<div class="card"><b>${esc(b.name)}</b><div class="mute small">per 100 g: ${b.per100.kcal} kcal · P ${b.per100.p} · C ${b.per100.c} · F ${b.per100.f}${b.serving ? ` · serving: ${esc(b.serving)}` : ''}</div>
    <div class="row" style="margin-top:8px"><input inputmode="decimal" id="bcg" placeholder="grams eaten" aria-label="Grams eaten"><button class="btn pri" data-act="bcadd">Add</button></div></div>`;
}
let scanTimer = null;
async function startScan() {
  closeOverlay();
  openOverlay(`<div class="row sp"><b>Point at the barcode</b><button class="btn sm" data-act="closeov">Cancel</button></div><video id="cam" playsinline muted style="width:100%;border-radius:10px;background:#000"></video>`);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    ui.stream = stream;
    const v = $('#cam'); v.srcObject = stream; await v.play();
    const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
    scanTimer = setInterval(async () => {
      try {
        const r = await det.detect(v);
        if (r.length) { const code = r[0].rawValue; closeOverlay(); openBarcode({ code }); document.querySelector('[data-act="bclook"]').click(); }
      } catch (e) { /* frame not ready */ }
    }, 350);
  } catch (e) { closeOverlay(); toast('Camera unavailable. Type the barcode number instead.'); openBarcode(); }
}

// ---------- Plan ----------
function viewSplit() {
  return `
    <h2>Weekly schedule</h2>
    <div class="card days">${DAYS.map((d, i) => `<div class="d"><span>${d}</span>
      <select data-act="sched" data-i="${i}" aria-label="${d}"><option value="">Rest</option>${S.templates.map((t) => `<option value="${t.id}" ${S.schedule[i] === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>`).join('')}</div>
    <h2>Workout days</h2>
    ${S.templates.length ? S.templates.map((t) => `<div class="card"><div class="row sp"><b>${esc(t.name)}</b>
      <span class="btns"><button class="btn sm" data-act="edittpl" data-id="${t.id}">Edit</button><button class="btn sm danger" data-act="deltpl" data-id="${t.id}">Delete</button></span></div>
      <div class="mute small">${t.ex.map((id) => esc(exById(id)?.name ?? '?')).join(', ') || 'No exercises'}</div></div>`).join('')
      : `<div class="empty"><b>No workout days yet</b>Add a preset below or build your own.</div>`}
    <button class="btn block" data-act="newtpl">+ New workout day</button>
    <h2>Presets</h2><div class="btns">${PRESETS.map((p, i) => `<button class="btn" data-act="preset" data-i="${i}">${esc(p.name)}</button>`).join('')}</div>
    <p class="mute small">A preset adds its days and fills the schedule. They are common choices, not a prescription. Check the exercises suit you.</p>`;
}
function applyPreset(i) {
  const made = PRESETS[i].days.map((d) => ({ id: uid(), name: d.name, ex: d.ex.filter((id) => exById(id)) }));
  S.templates.push(...made);
  const slots = { 1: [0, 2, 4], 2: [0, 1, 3, 4], 3: [0, 1, 2, 4, 5, 6] }[made.length];
  slots.forEach((day, k) => (S.schedule[day] = made[k % made.length].id));
  save(); render(); toast(`${PRESETS[i].name} added`);
}

const opt = (v, cur, label) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${label}</option>`;
function viewDiet() {
  const p = S.profile, t = C.targets(p), lastW = [...S.weights].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  const plan = S.plan;
  const planSum = plan ? plan.meals.reduce((a, m) => { for (const x of m.items) { a.kcal += x.kcal; a.p += x.p; a.c += x.c; a.f += x.f; } return a; }, { kcal: 0, p: 0, c: 0, f: 0 }) : null;
  return `<div class="cols"><div class="col">
    <div class="card"><b>About you</b>
      <div class="grid2" style="margin-top:8px">
        <label class="mute small">Sex<select data-prof="sex">${opt('m', p.sex, 'Male')}${opt('f', p.sex, 'Female')}</select></label>
        <label class="mute small">Age<input inputmode="numeric" data-prof="age" value="${esc(p.age)}"></label>
        <label class="mute small">Height (cm)<input inputmode="decimal" data-prof="cm" value="${esc(p.cm)}"></label>
        <label class="mute small">Weight (kg)<input inputmode="decimal" data-prof="kg" value="${esc(p.kg)}"></label>
        <label class="mute small">Activity<select data-prof="activity">${opt('sedentary', p.activity, 'Desk job, little exercise')}${opt('light', p.activity, 'Light (1–3 sessions/wk)')}${opt('moderate', p.activity, 'Moderate (3–5/wk)')}${opt('high', p.activity, 'High (6–7/wk)')}</select></label>
        <label class="mute small">Goal<select data-prof="goal">${opt('cut', p.goal, 'Lose fat (−15%)')}${opt('maintain', p.goal, 'Maintain')}${opt('bulk', p.goal, 'Build (+10%)')}</select></label>
        <label class="mute small">Protein (g per kg)<input inputmode="decimal" data-prof="proteinPerKg" value="${esc(p.proteinPerKg)}"></label>
      </div>
      ${lastW ? `<button class="btn sm" style="margin-top:8px" data-act="usew">Use latest weigh-in (${lastW.kg} kg)</button>` : ''}</div>
    <div class="card"><b>Meal plan preferences</b>
      <div class="grid2" style="margin-top:8px">
        <label class="mute small">Diet<select data-prof="diet">${opt('vegetarian', p.diet, 'Vegetarian')}${opt('eggetarian', p.diet, 'Eggetarian')}${opt('non-vegetarian', p.diet, 'Non-vegetarian')}</select></label>
        <label class="mute small">Meals per day<select data-prof="meals">${[3, 4, 5, 6].map((n) => opt(n, p.meals, n)).join('')}</select></label>
        <label class="mute small">Cuisine<input type="text" data-prof="cuisine" value="${esc(p.cuisine)}"></label>
        <label class="mute small">Notes<input type="text" data-prof="notes" value="${esc(p.notes)}" placeholder="e.g. no dairy, budget"></label></div>
      <button class="btn pri block" style="margin-top:10px" data-act="genplan" ${t ? '' : 'disabled'}>Generate a day of meals (AI)</button></div>
    </div><div class="col">
    ${t ? `<div class="card"><div class="row sp"><b>Daily targets</b><span class="mute small">BMR ${t.bmr} · maintenance ${t.tdee}</span></div>
      <div class="targets"><div><b>${t.kcal}</b><span>kcal</span></div><div><b>${t.protein}</b><span>protein g</span></div><div><b>${t.carbs}</b><span>carbs g</span></div><div><b>${t.fat}</b><span>fat g</span></div></div>
      ${t.belowBmr ? '<div class="small" style="color:var(--bad)">This is below your estimated resting energy. Consider a smaller deficit.</div>' : ''}
      <div class="mute small">Formula estimates (Mifflin-St Jeor), often off by a few hundred kcal for one person. After 2–3 weeks, adjust from your weight trend in Progress → Body. Protein defaults to 1.8 g/kg, within the 1.6–2.2 range commonly cited for lifters; fat is 25% of calories.</div></div>`
      : `<div class="empty"><b>Fill in age, height and weight</b>Targets appear here.</div>`}
    ${plan ? `<h2>Suggested day <span class="mute small">(${new Date(plan.at).toLocaleDateString()})</span></h2>
      ${plan.meals.map((m, mi) => `<div class="card"><div class="row sp"><b>${esc(m.name)}</b><button class="btn sm" data-act="logplanmeal" data-mi="${mi}">Log to ${ui.day === today() ? 'today' : ui.day}</button></div>
        ${m.items.map((x) => `<div class="small" style="margin-top:4px">${esc(x.name)} <span class="mute">${x.grams} g · ${x.kcal} kcal · P ${x.p}</span></div>`).join('')}</div>`).join('')}
      <div class="card"><b>Totals from the model's own numbers</b><div class="small">${Math.round(planSum.kcal)} kcal · P ${Math.round(planSum.p)} · C ${Math.round(planSum.c)} · F ${Math.round(planSum.f)}${t ? `<br><span class="mute">Target ${t.kcal} kcal · P ${t.protein}. ${Math.abs(planSum.kcal - t.kcal) / t.kcal > 0.1 ? 'More than 10% off the target: adjust portions or regenerate.' : 'Within 10% of target.'}</span>` : ''}</div></div>` : ''}
    <p class="mute small">The targets are calculated in code. The model only suggests foods, and its numbers can be wrong, so read the totals before you trust them. This is general information, not medical advice.</p>
    </div></div>`;
}


// ---------- Coach ----------
const flagLine = (m) => m.flags.length ? m.flags.join('; ') : 'ok';
function coachHeadline(ms) {
  const hot = ms.filter((m) => m.daysSince !== null && m.daysSince <= 1).map((m) => m.muscle);
  const cold = ms.filter((m) => m.daysSince !== null && m.daysSince >= 10).sort((a, b) => b.daysSince - a.daysSince);
  const none = ms.every((m) => m.daysSince === null);
  if (none) return 'Nothing logged yet. Log a few sessions and I can say something useful.';
  const parts = [];
  if (hot.length) parts.push(`${hot.join(' and ')} ${hot.length > 1 ? 'were' : 'was'} hit within the last day. Leave ${hot.length > 1 ? 'them' : 'it'} alone today.`);
  if (cold.length) parts.push(`${cold[0].muscle} has not been trained for ${cold[0].daysSince} days.`);
  return parts.join(' ') || 'No muscle is being hammered or ignored right now. Keep the pattern going.';
}
function coachFactsNow() { return C.coachFacts({ sessions: S.sessions, exercises: S.exercises, meals: S.meals, weights: S.weights, profile: S.profile, today: today(), indirect: S.settings.indirect }); }
function viewCoach() {
  const P = persona(S.ai.persona), cc = ui.coach, c = aiCfg(), ready = !!(c.key && c.text);
  const ms = C.muscleStatus(S.sessions.filter((x) => x.done), S.exercises, today(), { indirect: S.settings.indirect });
  const exOpts = (sel) => `<option value="">Choose…</option>${[...S.exercises].sort((a, b) => a.name.localeCompare(b.name)).map((e) => opt(e.id, sel, esc(e.name))).join('')}`;
  const plan = cc.plan, dis = cc.busy ? 'disabled' : '';
  const logHtml = cc.log.map((x) => `<div class="card coachans"><div class="mute small"><b>${esc(x.title)}</b> · ${esc(x.at)} <span class="pill">AI</span></div><div class="ans">${esc(x.text).replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>')}</div></div>`).join('');
  return `<div class="cols"><div class="col">
    <div class="card coachhead"><div class="av">${P.avatar(cc.busy ? 'think' : 'idle')}</div>
      <div class="grow"><div class="cname">${esc(P.name)}</div><div class="mute small">${esc(P.tag)}</div><p class="say">${esc(coachHeadline(ms))}</p></div></div>
    ${AI_WARN}
    ${ready ? '' : `<div class="card"><b>${esc(P.name)} needs a key to answer.</b><div class="mute small" style="margin:4px 0 8px">Add a free Groq or OpenRouter key to unlock the questions below. The muscle check works without one.</div><button class="btn sm" data-act="goto" data-tab="more">Open AI settings</button></div>`}
    <h2>Ask ${esc(P.name)}</h2>
    <div class="btns"><button class="btn pri" data-act="coachplan" ${dis}>What should I train today?</button>
      <button class="btn" data-act="coachtask" data-k="week" ${dis}>Review my week</button>
      <button class="btn" data-act="coachtask" data-k="diet" ${dis}>Diet check</button></div>
    <details class="fold" data-k="cmp" ${ui.open.cmp ? 'open' : ''}><summary><span><b>Compare two exercises</b><small>Ask the coach which one suits you better</small></span></summary><div class="foldbody">
      <div class="row"><select data-act="cca" aria-label="First exercise">${exOpts(cc.a)}</select><select data-act="ccb" aria-label="Second exercise">${exOpts(cc.b)}</select></div>
      <button class="btn block" style="margin-top:8px" data-act="coachtask" data-k="cmp" ${dis}>Compare</button></div></details>
    <div class="row" style="margin-top:10px"><input type="text" id="cq" placeholder="Ask anything about your training" aria-label="Ask the coach" value="${esc(cc.q)}"><button class="btn" data-act="coachtask" data-k="ask" ${dis}>Ask</button></div>
    </div><div class="col">
    ${cc.busy ? `<div class="card"><b>${esc(cc.busy)}</b><div class="skel" style="height:14px"></div><div class="skel" style="height:14px;width:80%"></div><div class="skel" style="height:14px;width:60%"></div><button class="btn sm" data-act="coachcancel">Cancel</button></div>` : ''}
    ${plan ? `<div class="card plan"><div class="mute small"><b>Today's suggestion</b> <span class="pill">AI</span></div><p class="say" style="margin:6px 0">${esc(plan.verdict)}</p>
      ${plan.picks.map((p) => { const e = exById(p.id); return e ? `<div class="row sp pick"><span><b>${esc(e.name)}</b> <span class="mute small">${p.sets} × ${esc(p.reps)}</span><br><small class="mute">${esc(p.why)}</small></span><button class="btn sm" data-act="coachadd" data-id="${esc(p.id)}">+ Add</button></div>` : ''; }).join('')}
      ${plan.warnings.map((w) => `<div class="small warnt" style="margin-top:6px">⚠ ${esc(w)}</div>`).join('')}
      <button class="btn block" style="margin-top:8px" data-act="coachaddall">Add all to today's workout</button></div>` : ''}
    ${logHtml}
    <h2>Muscle check <span class="pill">computed, not AI</span></h2>
    <div class="card">${ms.map((m) => `<div class="row sp mchk" style="margin:6px 0"><span><b>${m.muscle}</b><br><small class="mute">${m.lastDate ? (m.daysSince === 0 ? 'today' : m.daysSince === 1 ? 'yesterday' : `${m.daysSince} days ago`) : 'never'} · this week ${m.thisWeekSets} · avg ${m.avgWeeklySets4w}/wk</small></span><small class="${m.flags.length ? 'warnt' : 'mute'}" style="text-align:right;max-width:55%">${esc(flagLine(m))}</small></div>`).join('')}
      <div class="mute small" style="margin-top:8px">Working sets only. The average is over the 4 full weeks before this one.</div></div>
    </div></div>`;
}
async function coachRun(label, fn) {
  const cc = ui.coach; if (cc.busy) return;
  if (!aiReady('text')) return;
  cc.busy = label; ui.abort = new AbortController(); const sig = ui.abort.signal; render();
  try { const r = await fn(sig); if (!sig.aborted) return r; }
  catch (e) { if (e.name !== 'AbortError' && !sig.aborted) toast(e.message); }
  finally { if (!sig.aborted) cc.busy = ''; if (ui.tab === 'coach') render(); }
}
const hhmm = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function coachAddEx(id) {
  if (!exById(id) || ui.cards.includes(id) || todaySession()?.entries.some((e) => e.exId === id)) return false;
  ui.cards.push(id); ui.drafts[id] = lastRows(id); return true;
}



// ---------- Account and cloud sync ----------
let cloud = null;
const APP_BUILD = 'forge-v14';
const WELCOME_KEY = 'liftbook.welcomed';
const ago = (t) => { if (!t) return 'never'; const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 45 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function acctStatusLine() {
  const st = cloud.status, n = st.pending;
  if (st.state === 'syncing') return 'Syncing…';
  if (st.state === 'offline') return `Offline. ${n ? plural(n, 'change') + ' waiting, uploads when you are back online.' : 'Everything is saved on this device.'}`;
  if (st.state === 'error') return `Sync problem: ${st.error} ${n ? `(${plural(n, 'change')} waiting)` : ''}`;
  return n ? `${plural(n, 'change')} waiting to upload` : `Synced ${ago(st.last)}`;
}
function acctHtml() {
  if (!cloud?.configured) return '';
  if (!cloud.signedIn) {
    const expired = cloud.status.error;
    return `<div class="card acct"><b>Back up and sync</b>
      <div class="mute small" style="margin:4px 0 10px">${expired ? esc(expired) : 'Sign in to keep your training safe in the cloud and use it on more than one device. Works offline either way.'}</div>
      <div class="btns"><button class="btn pri sm" data-act="authopen" data-v="in">Sign in</button><button class="btn sm" data-act="authopen" data-v="up">Create account</button></div></div>`;
  }
  const u = cloud.user, st = cloud.status;
  return `<div class="card acct"><div class="row sp"><span><b>${esc(u.username || u.email)}</b><br><small class="mute">${esc(u.email)}</small></span><span class="sdot ${st.state}" title="${esc(st.state)}"></span></div>
    <div class="small ${st.state === 'error' ? 'warnt' : 'mute'}" style="margin:8px 0" id="acctst" role="status">${esc(acctStatusLine())}</div>
    <div class="btns"><button class="btn sm" data-act="syncnow" ${st.state === 'syncing' ? 'disabled' : ''}>Sync now</button><button class="btn sm" data-act="signout">Sign out</button></div>
    <details style="margin-top:10px"><summary class="mute small">More account options</summary>
      <div class="btns" style="margin-top:8px"><button class="btn sm" data-act="signoutwipe">Sign out and clear this device</button><button class="btn sm danger" data-act="delacct">Delete my account…</button></div>
      <div class="mute small" style="margin-top:6px">Deleting removes your login and all cloud data for good. Data on this device stays until you clear it.</div></details></div>`;
}
function refreshAcct() { const el = $('#acct'); if (el) el.innerHTML = acctHtml(); }
function softRender() { // re-render unless the person is typing in the page
  const a = document.activeElement;
  if (a && a.matches?.('input, textarea, select') && $('#view')?.contains(a)) { ui.stale = true; return; }
  render();
}
function seedHashes() {
  if (!ui.seedH) ui.seedH = new Map(SEED_EXERCISES.map((e) => [e.id, Y.hash({ ...e, secondary: [...e.secondary], needs: [...e.needs] })]));
  return ui.seedH;
}
function setupCloud() {
  cloud = new Cloud({
    getState: () => S, seedHashes,
    blankKv: () => { const b = blank(); return { settings: b.settings, profile: b.profile, gyms: b.gyms, schedule: b.schedule }; },
    setState: (raw) => { const keep = S.ai; S = merge(raw); S.ai = keep; save(); softRender(); return S; },
    resetLocal: async () => { S = blank(); ui.cards = []; ui.drafts = {}; dirty = true; await flush(); render(); },
    confirmSwitch: async ({ pending }) => confirm(`This device holds another account's data${pending ? ` (${plural(pending, 'change')} never uploaded)` : ''}. Signing in replaces it with this account's data. The other account's cloud data is not touched. Continue?`),
    onChange: (st) => { if (ui.tab === 'more') refreshAcct(); if (ui.syncWas === 'syncing' && st.state === 'idle') { render(); } ui.syncWas = st.state; },
  });
  if (cloud.signedIn) cloud.start();
}
function authSheet(mode = 'in', msg = '') {
  ui.auth = { mode };
  const up = mode === 'up', fg = mode === 'forgot';
  openOverlay(`<div class="row sp"><b>${fg ? 'Reset password' : up ? 'Create account' : 'Sign in'}</b><button class="btn sm" data-act="closeov">Close</button></div>
    ${fg || up ? '' : ''}<form id="authform" novalidate autocomplete="on">
      ${fg ? `<label class="mute small" for="au_email">Email you signed up with</label><input id="au_email" type="email" autocomplete="email" inputmode="email">`
        : up ? `<label class="mute small" for="au_user">Username (lowercase letters, numbers, _)</label><input id="au_user" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="20">
               <label class="mute small" for="au_email">Email</label><input id="au_email" type="email" autocomplete="email" inputmode="email">
               <label class="mute small" for="au_pw">Password (8+ characters)</label><input id="au_pw" type="password" autocomplete="new-password">`
        : `<label class="mute small" for="au_login">Username or email</label><input id="au_login" type="text" autocomplete="username" autocapitalize="none" spellcheck="false">
               <label class="mute small" for="au_pw">Password</label><input id="au_pw" type="password" autocomplete="current-password">`}
      <div id="autherr" class="small warnt" role="alert" style="min-height:20px;margin:6px 0">${esc(msg)}</div>
      <button class="btn pri block" type="submit" id="authgo">${fg ? 'Send reset link' : up ? 'Create account' : 'Sign in'}</button>
    </form>
    <div class="row sp" style="margin-top:10px">${mode === 'in' ? `<button class="btn sm" data-act="authopen" data-v="up">New here? Create account</button><button class="btn sm" data-act="authopen" data-v="forgot">Forgot password</button>` : `<button class="btn sm" data-act="authopen" data-v="in">Back to sign in</button>`}</div>
    <div class="mute small" style="margin-top:10px">Your training data lives on this device first and syncs when online. AI keys never leave this device.</div>`);
  setTimeout(() => $('#au_login, #au_user, #au_email')?.focus(), 50);
}
async function authSubmit() {
  const mode = ui.auth?.mode, err = (m) => { const e = $('#autherr'); if (e) e.textContent = m; }, btn = $('#authgo');
  const v = (id) => ($(id)?.value || '');
  btn.disabled = true; err('');
  try {
    if (mode === 'forgot') { await cloud.recover(v('#au_email')); err(''); $('#autherr').classList.remove('warnt'); err('If that email has an account, a reset link is on its way. Check spam too.'); btn.disabled = false; return; }
    const r = mode === 'up' ? await cloud.signUp({ username: v('#au_user'), email: v('#au_email'), password: v('#au_pw') }) : await cloud.signIn({ login: v('#au_login'), password: v('#au_pw') });
    if (r?.needsConfirm) { $('#autherr').classList.remove('warnt'); err(`Almost there: confirm the link we emailed to ${r.email}, then sign in.`); btn.disabled = false; return; }
    if (r?.cancelled) { closeOverlay(); return; }
    try { localStorage.setItem(WELCOME_KEY, '1'); } catch (e) { /* ignore */ }
    closeOverlay(); toast(`Signed in as ${cloud.user.username || cloud.user.email}. Syncing…`); render();
  } catch (e) { err(e.message); btn.disabled = false; }
}
function feedbackSheet(msg = '') {
  openOverlay(`<div class="row sp"><b>Send feedback</b><button class="btn sm" data-act="closeov">Close</button></div>
    <form id="fbform" novalidate>
      <label class="mute small" for="fb_kind">What is it?</label>
      <select id="fb_kind"><option value="bug">Something is broken</option><option value="idea">An idea or something missing</option><option value="like">Something I liked</option></select>
      <label class="mute small" for="fb_msg">Details (what you did, what you expected, what happened)</label>
      <textarea id="fb_msg" rows="6" maxlength="2000" style="width:100%"></textarea>
      <div id="fberr" class="small warnt" role="alert" style="min-height:20px;margin:6px 0">${esc(msg)}</div>
      <button class="btn pri block" type="submit" id="fbgo">Send</button>
    </form>
    <div class="mute small" style="margin-top:10px">We attach your username, this screen's size, your browser's name and the app version. Nothing else from your training data.</div>`);
  setTimeout(() => $('#fb_msg')?.focus(), 50);
}
async function feedbackSubmit() {
  const err = (m) => { const e = $('#fberr'); if (e) e.textContent = m; }, btn = $('#fbgo');
  btn.disabled = true; err('');
  try {
    await cloud.sendFeedback({ kind: $('#fb_kind').value, message: $('#fb_msg').value, meta: { app: APP_BUILD, tab: ui.tab, w: innerWidth, h: innerHeight, user: cloud.user?.username || '', ua: navigator.userAgent.slice(0, 160) } });
    closeOverlay(); toast('Thanks, got it');
  } catch (e) { err(e.message || 'Could not send. Check your connection and try again.'); btn.disabled = false; }
}
function recoverySheet(session) {
  ui.recovery = session;
  openOverlay(`<b>Set a new password</b><form id="recform" novalidate><label class="mute small" for="rc_pw">New password (8+ characters)</label><input id="rc_pw" type="password" autocomplete="new-password"><div id="autherr" class="small warnt" role="alert" style="min-height:20px;margin:6px 0"></div><button class="btn pri block" type="submit">Save password and sign in</button></form>`);
  setTimeout(() => $('#rc_pw')?.focus(), 50);
}
function welcomeSheet() {
  openOverlay(`<b>Welcome to Liftbook</b><p class="mute" style="margin:6px 0 12px">Log workouts and food, see what you train, ask a coach. Your data stays on this device. Create a free account to back it up and use it on more than one device.</p>
    <div class="btns"><button class="btn pri" data-act="authopen" data-v="up">Create account</button><button class="btn" data-act="authopen" data-v="in">Sign in</button><button class="btn" data-act="welcomeno">Not now</button></div>`);
}
document.addEventListener('toggle', (e) => { const k = e.target?.dataset?.k; if (k && e.target.tagName === 'DETAILS') ui.open[k] = e.target.open; }, true);
document.addEventListener('submit', (e) => {
  if (e.target.id === 'authform') { e.preventDefault(); authSubmit(); }
  if (e.target.id === 'fbform') { e.preventDefault(); feedbackSubmit(); }
  if (e.target.id === 'recform') {
    e.preventDefault(); const pw = $('#rc_pw').value, err = (m) => { $('#autherr').textContent = m; };
    cloud.setPassword(pw, ui.recovery).then(() => { ui.recovery = null; closeOverlay(); toast('Password updated. You are signed in.'); render(); }).catch((x) => err(x.message));
  }
});

// ---------- More ----------
function viewMore() {
  const s = S.settings, ai = S.ai, aiC = aiCfg();
  const vm = ui.models.filter((m) => m.vision), tm = ui.models;
  const dt = (k, title, hint, body, cls = '') => `<details class="fold ${cls}" data-k="${k}" ${ui.open[k] ? 'open' : ''}><summary><span><b>${title}</b><small>${hint}</small></span></summary><div class="foldbody">${body}</div></details>`;
  const aiBody = `<div class="seg" role="group" aria-label="AI provider">${['openrouter', 'groq'].map((p) => `<button data-act="aiprov" data-v="${p}" aria-pressed="${aiC.provider === p}">${L.PROVIDERS[p].name}</button>`).join('')}</div>
      <label class="mute small" style="display:block;margin-top:8px">${aiC.name} key (<a href="${L.PROVIDERS[aiC.provider].keyUrl}" target="_blank" rel="noopener">get one</a>)</label>
      <input type="password" autocomplete="off" data-act="aikey" value="${esc(aiC.key)}" placeholder="${L.PROVIDERS[aiC.provider].keyHint}" aria-label="${aiC.name} key">
      <label class="mute small">Model for photos (must support images)</label>
      <input type="text" list="vm" data-act="aivm" value="${esc(aiC.vision)}" placeholder="e.g. a vision model id" aria-label="Vision model"><datalist id="vm">${vm.map((m) => `<option value="${esc(m.id)}">${m.free ? 'free · ' : ''}${esc(m.name)}</option>`).join('')}</datalist>
      <label class="mute small">Model for coach, lookups and meal plans (blank = same as photo model)</label>
      <input type="text" list="tm" data-act="aitm" value="${esc(aiC.provider === 'groq' ? ai.groqText : ai.textModel)}" aria-label="Text model"><datalist id="tm">${tm.map((m) => `<option value="${esc(m.id)}">${m.free ? 'free · ' : ''}${esc(m.name)}</option>`).join('')}</datalist>
      <div class="btns" style="margin-top:8px"><button class="btn sm" data-act="loadmodels">Load model list</button><button class="btn sm" data-act="testai">Test connection</button></div>
      <div class="mute small" style="margin-top:6px">${ui.models.length ? `${ui.models.length} models loaded (${vm.length} with vision${aiC.provider === 'groq' ? ', guessed from the model name' : ''}, ${ui.models.filter((m) => m.free).length} free).` : `Tap "Load model list" to see what your key can use.${aiC.provider === 'groq' ? ' Groq needs the key first.' : ' Free models change often and some log prompts, so check OpenRouter’s privacy settings.'}`}</div>
      <div class="mute small">Keys are stored per provider on this device and go only to that provider. Photos and text go to ${aiC.name} and the model provider. Keys are left out of backups.</div>`;
  return `
    <div id="acct">${acctHtml()}</div>
    ${cloud?.signedIn ? `<div class="card"><b>Tell me what's broken or missing</b><div class="mute small" style="margin:4px 0 10px">This goes straight to the developer. Bugs, ideas, or what you liked.</div><button class="btn sm" data-act="fbopen">Send feedback</button></div>` : ''}
    <h2>Preferences</h2>
    <div class="card"><label class="mute small">Weight unit</label>
      <select data-act="unit">${opt('kg', s.unit, 'kg')}${opt('lb', s.unit, 'lb')}</select>
      <label class="mute small" style="display:block;margin-top:8px">Rest timer after each ticked set</label>
      <select data-act="autorest" aria-label="Auto rest timer">${[[0, 'Off'], [60, '60 s'], [90, '90 s'], [120, '2 min'], [180, '3 min']].map(([v, l]) => opt(v, s.autoRest, l)).join('')}</select></div>
    <h2>Set up your gym</h2>
    <div class="btns"><button class="btn" data-act="gymmanage">Gyms and equipment</button><button class="btn" data-act="exmanage">Manage exercises</button><button class="btn" data-act="goto" data-to="train" data-sub="program">Weekly plan</button></div>
    <h2>Extras</h2>
    ${dt('adv', 'Fine-tuning', 'How volume is counted and the target range for sets', `<label class="chk"><input type="checkbox" data-act="indirect" ${s.indirect ? 'checked' : ''}> Also give half credit to helper muscles (e.g. triceps on bench)</label>
      <div class="row" style="margin-top:6px"><div class="grow"><label class="mute small">Weekly sets target, low</label><input type="number" inputmode="numeric" data-act="lo" value="${s.lo}"></div>
      <div class="grow"><label class="mute small">high</label><input type="number" inputmode="numeric" data-act="hi" value="${s.hi}"></div></div>`)}
    ${dt('ai', 'AI features (optional)', 'Needed for the Coach, food photos and exercise lookup. Everything else works without it.', aiBody)}
    ${dt('data', 'Backup and reset', 'Export your data, restore it, or erase everything', `<p class="mute small" style="margin-top:0">Stored in a database in this browser, on this device. Nothing is uploaded unless you use the AI features or sign in. Clearing site data erases it, so export now and then.</p>
    <div class="btns"><button class="btn" data-act="exportjson">Backup (JSON)</button><button class="btn" data-act="exportcsv">Workouts CSV</button><button class="btn" data-act="exportfood">Food CSV</button><button class="btn" data-act="importjson">Restore JSON</button></div>
    <input type="file" id="file" accept="application/json,.json" hidden>
    <button class="btn danger" style="margin-top:12px" data-act="reset">Erase everything</button>`)}
    <p class="mute small" style="margin-top:20px">Liftbook · ${APP_BUILD} · ${db ? 'IndexedDB storage' : 'basic storage (database unavailable)'}</p>`;
}

// ---------- Overlay (picker, template editor, etc.) ----------
function openOverlay(html) { const o = $('#overlay'); o.innerHTML = `<div class="sheet">${html}</div>`; o.hidden = false; }
function closeOverlay() {
  clearInterval(scanTimer); scanTimer = null;
  if (ui.stream) { ui.stream.getTracks().forEach((t) => t.stop()); ui.stream = null; }
  const o = $('#overlay'); o.hidden = true; o.innerHTML = ''; ui.picker = null;
}
function pickerList(q) {
  q = q.trim().toLowerCase();
  const eq = equipSet(), rec = recentMap();
  const match = S.exercises.filter((e) => (!ui.pickMuscle || e.primary === ui.pickMuscle) && (!q || e.name.toLowerCase().includes(q) || e.primary.toLowerCase().includes(q)));
  const list = match.filter((e) => ui.showAll || C.exAvailable(e, eq)).sort((a, b) => (rec.get(b.id) || '').localeCompare(rec.get(a.id) || '') || a.name.localeCompare(b.name));
  const hidden = match.length - list.length;
  const sel = ui.picker?.selected;
  return list.map((e) => `<button class="item" data-act="choose" data-id="${e.id}"><span>${sel?.includes(e.id) ? '✓ ' : ''}${esc(e.name)}</span><small>${e.primary}${C.exAvailable(e, eq) ? '' : ' · not in gym'}</small></button>`).join('')
    + (hidden ? `<button class="item" data-act="showall"><span class="mute">${hidden} more need equipment not ticked for this gym</span><small>Show</small></button>` : '')
    || `<div class="empty">No match. Create it below.</div>`;
}
const aiexBtn = (q) => (q.trim().length >= 2 ? `<button class="item aihelp" data-act="aiex"><span>✨ Ask AI to identify “${esc(q.trim())}”</span><small>machine or exercise</small></button>` : '');
function openPicker(mode, selected = []) {
  ui.showAll = false; ui.pickMuscle = null;
  ui.picker = { mode, selected: [...selected] };
  openOverlay(`<div class="row"><input type="search" id="q" placeholder="Search exercises or muscles" aria-label="Search exercises"><button class="btn" data-act="closeov">${mode === 'tpl' ? 'Done' : 'Cancel'}</button></div>
    <div class="chips pm">${C.MUSCLES.map((m) => `<button class="chip" data-act="pickm" data-v="${m}" aria-pressed="false">${m}</button>`).join('')}</div>
    <div class="mute small">Showing what ${esc(gym().name)} has${ui.showAll ? ' (all exercises shown)' : ''}.</div>
    <div class="list" id="plist">${pickerList('')}</div><div id="aislot"></div>
    <details><summary class="mute small" style="min-height:36px">Create a new exercise</summary>
      <div class="row" style="margin-top:6px"><input type="text" id="nn" placeholder="Name"><select id="np">${C.MUSCLES.map((m) => `<option>${m}</option>`).join('')}</select></div>
      <select id="ne" style="margin-top:6px" aria-label="Equipment"><option value="">No equipment</option>${EQUIPMENT.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>
      <button class="btn block" style="margin-top:8px" data-act="createex">Create</button></details>`);
}
function renderAiEx() {
  const r = ui.aiex, g = gym(), needGym = r.needs[0] && !g.equip.includes(r.needs[0]), eqName = EQUIPMENT.find((e) => e.id === r.needs[0])?.name;
  openOverlay(`<div class="row sp"><b>AI found this</b><button class="btn sm" data-act="aiexback">Back</button></div>${AI_WARN}
    <div class="card"><label class="mute small">Name</label><input type="text" id="aen" value="${esc(r.name)}" aria-label="Exercise name">
      <label class="mute small">Main muscle (check this)</label><select id="aep" aria-label="Main muscle">${C.MUSCLES.map((m) => opt(m, r.primary, m)).join('')}</select>
      <div class="mute small" style="margin-top:6px">Also works: ${r.secondary.length ? r.secondary.join(', ') : 'nothing notable'}${eqName ? ` · Equipment type: ${esc(eqName)}` : ''}</div>
      ${r.note ? `<div class="small" style="margin-top:6px">${esc(r.note)}</div>` : ''}
      ${needGym ? `<label class="chk" style="margin-top:8px"><input type="checkbox" id="aeg" checked> Mark ${esc(eqName)} as available at ${esc(g.name)}</label>` : ''}</div>
    <button class="btn pri block" data-act="aiexadd">Add to my exercises</button>`);
}
function editTemplate(id) {
  const t = id ? S.templates.find((x) => x.id === id) : { id: uid(), name: '', ex: [] };
  ui.tpl = { ...t, ex: [...t.ex] };
  renderTplEditor();
}
function renderTplEditor() {
  const t = ui.tpl;
  openOverlay(`<input type="text" id="tn" placeholder="Name, e.g. Push" value="${esc(t.name)}" aria-label="Workout day name">
    <div class="list">${t.ex.map((id, i) => `<div class="item"><span>${esc(exById(id)?.name ?? '?')}</span><span><button class="x" data-act="tup" data-i="${i}" aria-label="Move up">↑</button><button class="x" data-act="tdel" data-i="${i}" aria-label="Remove">✕</button></span></div>`).join('') || '<div class="empty">No exercises yet.</div>'}</div>
    <button class="btn" data-act="tadd">+ Add exercises</button>
    <div class="row"><button class="btn grow" data-act="closeov">Cancel</button><button class="btn pri grow" data-act="tsave">Save</button></div>`);
}
function openExManage() {
  openOverlay(`<div class="row sp"><b>Exercises</b><button class="btn sm" data-act="closeov">Close</button></div>
    <div class="list">${[...S.exercises].sort((a, b) => a.name.localeCompare(b.name)).map((e) => `<button class="item" data-act="exedit" data-id="${e.id}"><span>${esc(e.name)}</span><small>${e.primary}${e.secondary?.length ? ' + ' + e.secondary.length : ''}</small></button>`).join('')}</div>`);
}
function openGyms() {
  openOverlay(`<div class="row sp"><b>Your gyms</b><button class="btn sm" data-act="closeov">Close</button></div>
    <div class="mute small">Tick the equipment each gym has. Machine brands don't matter, only the type.</div>
    <div class="list">${S.gyms.map((g) => `<button class="item" data-act="gymedit" data-id="${g.id}"><span>${esc(g.name)}${g.id === S.gymId ? ' ✓' : ''}</span><small>${g.equip.length} items</small></button>`).join('')}</div>
    <button class="btn" data-act="gymadd">+ New gym</button>`);
}
function openGymEdit(id) {
  const g = S.gyms.find((x) => x.id === id);
  openOverlay(`<input type="text" id="gn" value="${esc(g.name)}" aria-label="Gym name">
    <div class="list"><div class="chips">${EQUIPMENT.map((q) => `<label class="chip"><input type="checkbox" data-eq="${q.id}" ${g.equip.includes(q.id) ? 'checked' : ''}> ${esc(q.name)}</label>`).join('')}</div></div>
    <div class="row"><button class="btn grow" data-act="gymmanage">Back</button><button class="btn pri grow" data-act="gymsave" data-id="${id}">Save</button></div>
    <button class="btn ghost danger" data-act="gymdel" data-id="${id}" ${S.gyms.length < 2 ? 'disabled' : ''}>Delete gym</button>`);
}
function openExEdit(id) {
  const e = exById(id);
  const used = S.sessions.some((s) => s.entries.some((en) => en.exId === id)) || S.templates.some((t) => t.ex.includes(id));
  openOverlay(`<div class="list"><input type="text" id="en" value="${esc(e.name)}" aria-label="Name">
    <label class="mute small">Primary muscle<select id="ep">${C.MUSCLES.map((m) => opt(m, e.primary, m)).join('')}</select></label>
    <div class="mute small">Also works (counts ½ set when that option is on)</div>
    <div class="chips">${C.MUSCLES.map((m) => `<label class="chip"><input type="checkbox" data-sec="${m}" ${e.secondary?.includes(m) ? 'checked' : ''}> ${m}</label>`).join('')}</div>
    <div class="mute small">Needs (leave empty if none)</div>
    <div class="chips">${EQUIPMENT.map((q) => `<label class="chip"><input type="checkbox" data-need="${q.id}" ${e.needs?.includes(q.id) ? 'checked' : ''}> ${esc(q.name)}</label>`).join('')}</div>
    </div><div class="row"><button class="btn grow" data-act="exmanage">Back</button><button class="btn pri grow" data-act="exsave" data-id="${id}">Save</button></div>
    <button class="btn ghost danger" data-act="exdel" data-id="${id}" ${used ? 'disabled' : ''}>${used ? 'In use, cannot delete' : 'Delete exercise'}</button>`);
}

// ---------- Render ----------
function startRest(sec) { ui.rest = Date.now() + sec * 1000; ui.restTotal = sec * 1000; }
function buzz(ms) { try { if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) navigator.vibrate?.(ms); } catch (e) { /* unsupported */ } }
// A new best deserves a moment: a gold plate spins up with sparks, then gets out of the way.
function celebrate(title, sub = '', force = false) {
  if (calm() && !force) { toast(sub ? `New e1RM best for ${sub}` : title); return; } // reduced motion: say it, don't show it
  document.querySelector('.prburst')?.remove();
  const el = document.createElement('div'); el.className = 'prburst'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<div class="prplate"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46"/><circle cx="50" cy="50" r="30"/><circle cx="50" cy="50" r="8"/></svg></div><b>${esc(title)}</b><span>${esc(sub)}</span>${Array.from({ length: 12 }, (_, i) => `<i style="--a:${i * 30}deg;--d:${70 + (i % 3) * 18}px"></i>`).join('')}`;
  document.body.appendChild(el); buzz([30, 40, 60]);
  setTimeout(() => el.remove(), 2100);
}
function render() {
  document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.tab === ui.tab)));
  const titles = { train: 'Train', food: 'Food', progress: 'Progress', coach: 'Coach', more: 'More' };
  $('#top').innerHTML = `<h1>${titles[ui.tab]}</h1>${ui.rest ? '<button class="rest" id="rest" hidden></button>' : ''}`;
  $('#view').classList.toggle('narrow', ui.tab === 'more' || ui.tab === 'coach' || (ui.tab === 'progress' && ui.sub.progress === 'weight') || (ui.tab === 'train' && ui.sub.train === 'program') || (ui.tab === 'food' && ui.sub.food === 'targets'));
  const vkey = `${ui.tab}/${ui.sub[ui.tab] || ''}`, fresh = vkey !== ui.vkey; ui.vkey = vkey;
  $('#view').innerHTML = { train: viewTrain, food: viewFood, progress: viewProgress, coach: viewCoach, more: viewMore }[ui.tab]();
  $('#view').classList.toggle('enter', fresh);
  if (fresh) countUp();
  if (ui.focusCard) { const el = document.querySelector(`[data-card="${CSS.escape(ui.focusCard)}"]`); ui.focusCard = null; el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  if (ui.tab === 'progress' && ui.sub.progress === 'map') mapAfterRender();
  tick();
}
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || navigator.webdriver;
function countUp() {
  if (calm()) return;
  document.querySelectorAll('.stat b').forEach((el) => {
    const raw = el.textContent, m = raw.match(/^([+-]?)([\d,]+(?:\.\d+)?)(.*)$/);
    if (!m) return;
    const end = parseFloat(m[2].replace(/,/g, '')), dec = (m[2].split('.')[1] || '').length, t0 = performance.now();
    if (!(end > 0)) return;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 600), v = end * (1 - Math.pow(1 - k, 3));
      el.textContent = m[1] + (dec ? v.toFixed(dec) : Math.round(v).toLocaleString()) + m[3];
      if (k < 1) requestAnimationFrame(step); else el.textContent = raw;
    };
    requestAnimationFrame(step);
  });
}
function tick() {
  const el = $('#rest');
  if (!el) return;
  if (!ui.rest) { el.hidden = true; return; }
  const left = Math.ceil((ui.rest - Date.now()) / 1000);
  if (left <= 0) { ui.rest = null; el.hidden = true; toast('Rest over'); try { navigator.vibrate?.(200); } catch (e) { /* unsupported */ } return; }
  el.hidden = false; el.textContent = `Rest ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  el.style.setProperty('--p', String(Math.max(0, Math.min(100, (left * 1000 / (ui.restTotal || left * 1000)) * 100))));
  el.classList.toggle('hot', left <= 10);
}
setInterval(tick, 500);

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
}
const exportable = () => ({ ...S, ai: { ...S.ai, key: '', groqKey: '' } }); // never write the API key into a backup
function foodCSV() {
  const q = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return ['date,meal,name,grams,kcal,protein_g,carbs_g,fat_g,source', ...[...S.meals].sort((a, b) => (a.date < b.date ? -1 : 1)).map((m) => [m.date, m.meal, m.name, m.grams, m.kcal, m.p, m.c, m.f, m.src].map(q).join(','))].join('\n') + '\n';
}

// ---------- Events ----------
document.addEventListener('click', async (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab && !tab.dataset.act) { if (ui.tab === 'train' && tab.dataset.tab !== 'train' && ui.sub.train === 'program') ui.sub.train = 'log'; ui.tab = tab.dataset.tab; ui.vb = null; render(); window.scrollTo(0, 0); return; }
  if (e.target.id === 'rest') { ui.rest = null; render(); return; }
  const mz = e.target.closest('[data-m]');
  if (mz) { mapSelect(mz.dataset.m); return; }
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'INPUT' || b.tagName === 'SELECT') return;
  const d = b.dataset;
  switch (d.act) {
    case 'sub': ui.sub[d.k] = d.v; ui.vb = null; render(); break;
    case 'm3view': get3D()?.view(d.v); break;
    case 'm3spin': { const on = get3D()?.spin(); b.setAttribute('aria-pressed', String(!!on)); break; }
    case 'm3mode': setMap3d(!map3dOn()); break;
    case 'mapscope': ui.mapScope = d.v; render(); break;
    case 'mapview': ui.mapView = d.v; if (ui.sel && !VIEW_MUSCLES[d.v].has(ui.sel)) ui.sel = null; render(); break;
    case 'mapreset': ui.sel = null; render(); break;
    case 'hintx': try { localStorage.setItem('liftbook.hint', '1'); } catch {} render(); break;
    case 'goto': ui.tab = d.to || d.tab; if (d.sub) ui.sub[ui.tab] = d.sub; render(); break;
    case 'logex': addCard(d.id); break;
    case 'pick': openPicker('log'); break;
    case 'showall': ui.showAll = true; if (ui.picker) { $('#plist').innerHTML = pickerList($('#q').value); } break;
    case 'choose':
      if (ui.picker.mode === 'log') { closeOverlay(); addCard(d.id); }
      else { const a = ui.picker.selected, i = a.indexOf(d.id); i < 0 ? a.push(d.id) : a.splice(i, 1); $('#plist').innerHTML = pickerList($('#q').value); }
      break;
    case 'createex': {
      const name = $('#nn').value.trim();
      if (!name) { toast('Give it a name'); break; }
      const need = $('#ne').value;
      S.exercises.push({ id: uid(), name, primary: $('#np').value, secondary: [], needs: need ? [need] : [] }); save(); $('#nn').value = ''; $('#plist').innerHTML = pickerList($('#q').value); toast(`${name} added`); break;
    }
    case 'closeov':
      if (ui.picker?.mode === 'tpl') { ui.tpl.ex = ui.picker.selected; closeOverlay(); renderTplEditor(); } else { closeOverlay(); render(); }
      break;
    case 'rest': startRest(+d.sec); render(); break;
    // exercise logger
    case 'starttpl': { const t = dayTemplate(); if (t) { for (const id of t.ex) if (exById(id) && !ui.cards.includes(id) && !todaySession()?.entries.some((e) => e.exId === id)) { ui.cards.push(id); ui.drafts[id] = lastRows(id); } render(); } break; }
    case 'cadd': { const rows = (ui.drafts[d.ex] ||= []), en = entryAt(d.ei), base = rows.at(-1) || en?.sets.at(-1); rows.push({ w: base?.w ?? '', r: base?.r ?? '', warm: false }); render(); break; }
    case 'cwarm': { const row = d.k === 's' ? entryAt(d.ei)?.sets[+d.i] : ui.drafts[d.ex]?.[+d.i]; if (row) { row.warm = !row.warm; if (d.k === 's') save(); render(); } break; }
    case 'cdel': {
      if (d.k === 's') { const en = entryAt(d.ei); if (en) { en.sets.splice(+d.i, 1); dropEmpty(+d.ei); save(); } } else ui.drafts[d.ex]?.splice(+d.i, 1);
      render(); break;
    }
    case 'ctick': {
      if (d.k === 'd') { if (commitDraft(d.ex, d.ei, +d.i)) render(); break; }
      const en = entryAt(d.ei); if (!en) break; // untick: back to a draft row
      const [st] = en.sets.splice(+d.i, 1); (ui.drafts[d.ex] ||= []).unshift({ w: st.w, r: st.r, warm: !!st.warm });
      if (!en.sets.length) { ui.cards.includes(d.ex) || ui.cards.push(d.ex); dropEmpty(+d.ei); }
      save(); render(); break;
    }
    case 'cremove': {
      const en = entryAt(d.ei);
      if (en && en.sets.length && !confirm(`Remove ${exById(d.ex)?.name ?? 'this exercise'} and its ${en.sets.length} logged set(s) from today?`)) break;
      if (en) { en.sets = []; dropEmpty(+d.ei); save(); }
      ui.cards = ui.cards.filter((x) => x !== d.ex); delete ui.drafts[d.ex]; render(); break;
    }
    case 'histmore': ui.histN += 60; render(); break;
    case 'totp': ui.totP = d.v; ui.totA = today(); render(); break;
    case 'totd': ui.totA = C.shiftAnchor(ui.totP, ui.totA, +d.d); render(); break;
    case 'totnow': ui.totA = today(); render(); break;
    case 'pickm': ui.pickMuscle = ui.pickMuscle === d.v ? null : d.v; document.querySelectorAll('[data-act="pickm"]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.v === ui.pickMuscle))); $('#plist').innerHTML = pickerList($('#q').value); break;
    case 'dstep': stepSet(d.f, +d.d); break;
    case 'dadd': { const last = ui.draft.sets.at(-1); ui.draft.sets.push({ w: last?.w ?? '', r: last?.r ?? '', warm: false }); renderLogger(); break; }
    case 'ddel': ui.draft.sets.splice(+d.si, 1); if (!ui.draft.sets.length) ui.draft.sets.push({ w: '', r: '', warm: false }); renderLogger(); break;
    case 'dwarm': ui.draft.sets[+d.si].warm = !ui.draft.sets[+d.si].warm; renderLogger(); break;
    case 'dcancel': closeOverlay(); break;
    case 'dsave': {
      const dr = ui.draft, ex = exById(dr.exId);
      const used = dr.sets.filter((x) => String(x.r).trim() !== '' || String(x.w).trim() !== '');
      const badSet = used.findIndex((x) => { const r = num(x.r), w = String(x.w).trim() === '' ? 0 : num(x.w); return !(Number.isFinite(r) && r >= 1 && r <= 100) || !(Number.isFinite(w) && w >= 0 && w <= 1000); });
      if (badSet >= 0) { toast(`Set ${dr.sets.indexOf(used[badSet]) + 1}: reps 1 to 100, weight 0 to 1000`); break; }
      const sets = used.map((x) => ({ w: String(x.w).trim() === '' ? '' : String(num(x.w)), r: String(Math.round(num(x.r))), warm: !!x.warm }));
      if (!sets.length) { toast('Add reps for at least one set'); break; }
      const prior = scopeFor(dr.exId).filter((x) => !dr.edit || x.id !== dr.edit.sid);
      const before = C.bestE1rm(prior, dr.exId), now = Math.max(0, ...sets.filter(C.isWorking).map((x) => C.e1rm(x.w, x.r)));
      if (dr.edit) S.sessions.find((x) => x.id === dr.edit.sid).entries[dr.edit.ei] = { exId: dr.exId, sets };
      else C.appendEntry(S.sessions, { date: today(), gymId: S.gymId, name: dayTemplate()?.name || 'Workout', now: Date.now(), id: uid() }, { exId: dr.exId, sets });
      save(); closeOverlay(); render();
      if (before > 0 && now > before) celebrate('New best', ex?.name ?? ''); else toast('Saved'); break;
    }
    case 'entryedit': openLogger(S.sessions.find((x) => x.id === d.sid).entries[+d.ei].exId, { sid: d.sid, ei: +d.ei }); break;
    case 'entrydel': {
      const e = ui.draft.edit, s = S.sessions.find((x) => x.id === e.sid);
      s.entries.splice(e.ei, 1);
      if (!s.entries.length) S.sessions = S.sessions.filter((x) => x.id !== s.id);
      save(); closeOverlay(); render(); toast('Deleted'); break;
    }
    // gyms
    case 'gymmanage': openGyms(); break;
    case 'gymedit': openGymEdit(d.id); break;
    case 'gymadd': { const g = { id: uid(), name: 'New gym', equip: [] }; S.gyms.push(g); S.gymId = g.id; save(); openGymEdit(g.id); break; }
    case 'gymsave': {
      const g = S.gyms.find((x) => x.id === d.id), name = $('#gn').value.trim();
      if (!name) { toast('Name the gym'); break; }
      g.name = name; g.equip = [...document.querySelectorAll('[data-eq]:checked')].map((c) => c.dataset.eq); save(); openGyms(); break;
    }
    case 'gymdel':
      if (confirm('Delete this gym? Logged workouts stay.')) { S.gyms = S.gyms.filter((x) => x.id !== d.id); if (S.gymId === d.id) S.gymId = S.gyms[0].id; save(); openGyms(); }
      break;
    case 'wk': ui.week = C.addDays(ui.week, 7 * +d.d); render(); break;
    case 'hist': ui.openHist = ui.openHist === d.id ? null : d.id; render(); break;
    case 'delsess': if (confirm('Delete this workout permanently?')) { S.sessions = S.sessions.filter((x) => x.id !== d.id); save(); render(); } break;
    case 'newtpl': editTemplate(null); break;
    case 'edittpl': editTemplate(d.id); break;
    case 'deltpl': if (confirm('Delete this workout day?')) { S.templates = S.templates.filter((t) => t.id !== d.id); S.schedule = S.schedule.map((x) => (x === d.id ? null : x)); save(); render(); } break;
    case 'tadd': ui.tpl.name = $('#tn').value; openPicker('tpl', ui.tpl.ex); break;
    case 'tup': { const a = ui.tpl.ex, i = +d.i; if (i > 0) [a[i - 1], a[i]] = [a[i], a[i - 1]]; ui.tpl.name = $('#tn').value; renderTplEditor(); break; }
    case 'tdel': ui.tpl.ex.splice(+d.i, 1); ui.tpl.name = $('#tn').value; renderTplEditor(); break;
    case 'tsave': {
      const name = $('#tn').value.trim();
      if (!name) { toast('Name the day'); break; }
      const t = { id: ui.tpl.id, name, ex: ui.tpl.ex };
      const i = S.templates.findIndex((x) => x.id === t.id);
      i < 0 ? S.templates.push(t) : (S.templates[i] = t);
      save(); closeOverlay(); render(); break;
    }
    case 'preset': applyPreset(+d.i); break;
    case 'strex': break;
    // weight
    case 'logweight': {
      const kg = num($('#bw').value);
      if (!(kg > 20 && kg < 400)) { toast('Enter your weight, for example 72.4'); break; }
      const date = today(), i = S.weights.findIndex((w) => w.date === date);
      const rec = { id: date, date, kg: Math.round(kg * 10) / 10 };
      i < 0 ? S.weights.push(rec) : (S.weights[i] = rec);
      S.profile.kg = rec.kg; save(); render(); toast('Saved'); break;
    }
    case 'delweight': S.weights = S.weights.filter((w) => w.id !== d.id); save(); render(); break;
    // food
    case 'day': ui.day = C.addDays(ui.day, +d.d); if (ui.day > today()) ui.day = today(); render(); break;
    case 'addfood': openAddFood(); break;
    case 'usefood': {
      const f = S.foods.find((x) => x.id === d.id);
      openOverlay(`<div class="row sp"><b>${esc(f.name)}</b><button class="btn sm" data-act="closeov">Cancel</button></div><div class="mute small">${f.per100.kcal} kcal · P ${f.per100.p} · C ${f.per100.c} · F ${f.per100.f} per 100 g</div>
        <div class="row"><input inputmode="decimal" id="ug" placeholder="grams eaten" aria-label="Grams eaten"><button class="btn pri" data-act="usefoodadd" data-id="${f.id}">Add</button></div>`);
      break;
    }
    case 'usefoodadd': {
      const f = S.foods.find((x) => x.id === d.id), g = num($('#ug').value);
      if (!(g > 0 && g <= 3000)) { toast('Enter the grams eaten'); break; }
      const m = C.scalePer100(f.per100, g);
      addMeal({ name: f.name, grams: g, kcal: m.kcal, p: m.p, c: m.c, f: m.f, src: 'saved' }); save(); closeOverlay(); render(); break;
    }
    case 'foodphoto': { if (!aiReady('vision')) break; $('#photo').click(); break; }
    case 'fooddesc': if (aiReady('text')) openDescribe(); break;
    case 'descgo': {
      const description = $('#desc').value.trim(); if (!description) { toast('Describe what you ate'); break; }
      const r = await runAI('Estimating…', () => L.foodFromText({ ...aiArgs('text'), description }));
      if (r) showReview(r.items, 'text', r.dropped); break;
    }
    // coach
    case 'coachplan': {
      const P = persona(S.ai.persona), eq = equipSet(), facts = coachFactsNow();
      const library = S.exercises.filter((e) => C.exAvailable(e, eq)).slice(0, 120);
      const r = await coachRun(`${P.name} is looking at your week…`, (signal) => L.coachPlan({ ...aiArgs('text'), persona: P, facts, library, signal }));
      if (r) { ui.coach.plan = r; render(); }
      break;
    }
    case 'coachtask': {
      const P = persona(S.ai.persona), cc = ui.coach, facts = coachFactsNow(), k = d.k;
      const ex = (id) => { const e = exById(id); return e ? { name: e.name, primary: e.primary, secondary: e.secondary, bestE1rm: Math.round(C.bestE1rm(S.sessions, id)) || null } : null; };
      let task, title;
      if (k === 'week') { title = 'Week review'; task = 'Review the recent sessions and the 4-week averages. Say what is working, what is a problem (spam on one muscle, neglected muscles, stalled lifts, too few sessions) and what to change next week. Cite numbers from the facts.'; }
      else if (k === 'diet') { title = 'Diet check'; task = `Compare foodThisWeek with targets. If fewer than 3 days were logged, say the data is too thin to judge and what to log. Otherwise say whether calories and protein are on target for the stated goal, the most likely problem, and 3 concrete fixes with ordinary foods that fit the diet (${S.profile.diet}, ${S.profile.cuisine}). Do not give medical advice.`; }
      else if (k === 'cmp') {
        const A = ex(cc.a), B = ex(cc.b);
        if (!A || !B || cc.a === cc.b) { toast('Pick two different exercises'); break; }
        title = `${A.name} vs ${B.name}`; facts.compare = [A, B];
        task = 'Compare the two exercises in facts.compare for this person: which is the better main choice for their goal and recent training, the real trade-offs (stability, range of motion, joint stress, equipment), and when each makes sense. Pick one and say why. Do not claim research you cannot name.';
      } else {
        const q = ($('#cq')?.value || cc.q).trim(); if (!q) { toast('Type a question first'); break; }
        cc.q = q; title = q.length > 40 ? q.slice(0, 38) + '…' : q;
        task = `The user asks: <<<${q}>>>\nAnswer using the facts. If it needs data you do not have, say so.`;
      }
      const r = await coachRun(`${P.name} is thinking…`, (signal) => L.coachAsk({ ...aiArgs('text'), persona: P, facts, task, signal }));
      if (r) { cc.log.unshift({ title, at: hhmm(), text: r.trim() }); cc.log = cc.log.slice(0, 6); if (k === 'ask') cc.q = ''; render(); }
      break;
    }
    case 'coachcancel': ui.abort?.abort(); ui.coach.busy = ''; render(); break;
    case 'coachadd': { const ok = coachAddEx(d.id); if (ok) { ui.tab = 'train'; ui.sub.train = 'log'; ui.focusCard = d.id; render(); toast(`${exById(d.id).name} added to today`); } else toast("Already in today's workout"); break; }
    case 'coachaddall': { let n = 0; for (const p of ui.coach.plan?.picks || []) if (coachAddEx(p.id)) n++; if (n) { ui.tab = 'train'; ui.sub.train = 'log'; render(); toast(`${n} exercise${n === 1 ? '' : 's'} added`); } else toast("Those are already in today's workout"); break; }
    // AI lookup in pickers
    case 'aiex': {
      const query = ($('#q')?.value || '').trim(); if (query.length < 2) { toast('Type the machine or exercise name first'); break; }
      if (!aiReady('text')) break;
      ui.pending = { mode: ui.picker?.mode || 'log', selected: [...(ui.picker?.selected || [])], query };
      const r = await runAI('Looking it up…', () => L.exerciseFromText({ ...aiArgs('text'), query, equipment: EQUIPMENT }));
      if (r === null) break;
      if (!r) { openPicker(ui.pending.mode, ui.pending.selected); $('#q').value = query; $('#plist').innerHTML = pickerList(query); toast('The AI could not place that confidently. Create it by hand below.'); break; }
      ui.aiex = r; renderAiEx(); break;
    }
    case 'aiexadd': {
      const r = ui.aiex, nm = ($('#aen')?.value || r.name).trim().slice(0, 60), pr = $('#aep')?.value || r.primary;
      if (!nm || !C.MUSCLES.includes(pr)) { toast('Name and muscle are needed'); break; }
      if (S.exercises.some((e) => e.name.toLowerCase() === nm.toLowerCase())) { toast('You already have an exercise with that name'); break; }
      S.exercises.push({ id: uid(), name: nm, primary: pr, secondary: r.secondary.filter((m) => m !== pr), needs: r.needs });
      const g = gym(); if ($('#aeg')?.checked && r.needs[0] && !g.equip.includes(r.needs[0])) g.equip.push(r.needs[0]);
      save(); const p = ui.pending || { mode: 'log', selected: [] }; ui.aiex = null;
      openPicker(p.mode, p.selected); $('#q').value = nm; $('#plist').innerHTML = pickerList(nm); toast(`${nm} added`); break;
    }
    case 'aiexback': { const p = ui.pending || { mode: 'log', selected: [] }; ui.aiex = null; openPicker(p.mode, p.selected); if (p.query) { $('#q').value = p.query; $('#plist').innerHTML = pickerList(p.query); } break; }
    case 'aifood': {
      const q = ($('#fq')?.value || '').trim(); if (q.length < 2) { toast('Type a food name first'); break; }
      if (!aiReady('text')) break;
      const r = await runAI('Estimating…', () => L.foodFromText({ ...aiArgs('text'), description: q }));
      if (r) showReview(r.items, 'text', r.dropped); break;
    }
    // account
    case 'fbopen': feedbackSheet(); break;
    case 'authopen': authSheet(d.v); break;
    case 'welcomeno': try { localStorage.setItem(WELCOME_KEY, '1'); } catch (e) { /* ignore */ } closeOverlay(); break;
    case 'syncnow': cloud.syncNow({ reason: 'manual' }); break;
    case 'signout': if (confirm('Sign out? Your data stays on this device and syncs again when you sign back in.')) { await cloud.signOut(); render(); toast('Signed out'); } break;
    case 'signoutwipe': { const n = cloud.pendingNow(); if (confirm(`Sign out and remove all Liftbook data from this device?${n ? ` ${plural(n, 'change')} have not been uploaded and will be lost. Tap Sync now first.` : ' Your cloud copy is untouched.'}`)) { await cloud.signOut({ wipe: true }); render(); toast('Signed out and cleared this device'); } break; }
    case 'delacct': {
      const typed = prompt(`This permanently deletes your account and all your cloud data. It cannot be undone.\n\nType DELETE to confirm.`);
      if (typed !== 'DELETE') { if (typed !== null) toast('Not deleted: you did not type DELETE'); break; }
      try { await cloud.deleteAccount(); render(); toast('Account deleted. Your data on this device is unchanged.'); } catch (e) { toast(e.message); }
      break;
    }
    case 'cancelai': ui.abort?.abort(); closeOverlay(); break;
    case 'foodman': openManual(); break;
    case 'mangosave': {
      const name = $('#mn').value.trim(), g = num($('#mg').value), k = num($('#mk').value), z = (id) => num($(id).value) || 0;
      if (!name || !(g > 0) || !(k >= 0)) { toast('Name, grams and kcal are needed'); break; }
      addMeal({ name, grams: g, kcal: k, p: z('#mp'), c: z('#mc'), f: z('#mf'), src: 'manual' }); save(); closeOverlay(); render(); break;
    }
    case 'foodcode': ui.bc = null; openBarcode(); break;
    case 'bcscan': startScan(); break;
    case 'bclook': {
      const code = $('#bcn').value.trim();
      try {
        const j = await L.lookupBarcode(code); const f = j && C.fromOFF(j);
        if (!f) { toast('Not found or no calorie data. Enter it manually.'); break; }
        ui.bc = f; $('#bcres').innerHTML = bcResult();
      } catch (err) { toast(err.message); }
      break;
    }
    case 'bcadd': {
      const g = num($('#bcg').value); if (!(g > 0 && g <= 3000)) { toast('Enter the grams eaten'); break; }
      const m = C.scalePer100(ui.bc.per100, g);
      addMeal({ name: ui.bc.name, grams: g, kcal: m.kcal, p: m.p, c: m.c, f: m.f, src: 'barcode' }); save(); closeOverlay(); render(); break;
    }
    case 'rvdel': ui.review.items.splice(+d.i, 1); renderReview(); break;
    case 'rvadd': {
      const r = ui.review; let n = 0;
      for (const x of r.items) { if (x.name.trim() && x.grams > 0) { addMeal({ ...x, name: x.name.trim(), src: r.src, meal: $('#rvmeal').value }); n++; } }
      save(); closeOverlay(); render(); toast(`${n} item${n === 1 ? '' : 's'} added`); break;
    }
    case 'editmeal': {
      const m = S.meals.find((x) => x.id === d.id);
      if (!m) { render(); break; }
      openOverlay(`<div class="row sp"><b>${esc(m.name)}</b><button class="btn sm" data-act="closeov">Cancel</button></div>
        <div class="mute small">${m.grams} g · ${m.kcal} kcal · P ${m.p} · C ${m.c} · F ${m.f}. Changing grams rescales the rest.</div>
        <div class="row"><input inputmode="decimal" id="eg" value="${m.grams}" aria-label="Grams"><button class="btn pri" data-act="mealsave" data-id="${m.id}">Save</button></div>
        <button class="btn ghost danger" data-act="mealdel" data-id="${m.id}">Delete entry</button>`);
      break;
    }
    case 'mealsave': {
      const m = S.meals.find((x) => x.id === d.id), g = num($('#eg').value);
      if (!m) { closeOverlay(); render(); break; }
      if (!(g > 0 && g <= 3000)) { toast('Enter grams'); break; }
      // An imported entry with 0 g cannot be rescaled, so it keeps its macros.
      const k = m.grams > 0 ? g / m.grams : 1;
      Object.assign(m, { grams: Math.round(g), kcal: Math.round(m.kcal * k), p: Math.round(m.p * k * 10) / 10, c: Math.round(m.c * k * 10) / 10, f: Math.round(m.f * k * 10) / 10 });
      save(); closeOverlay(); render(); break;
    }
    case 'mealdel': S.meals = S.meals.filter((x) => x.id !== d.id); save(); closeOverlay(); render(); break;
    // diet
    case 'usew': { const w = [...S.weights].sort((a, b) => (a.date < b.date ? 1 : -1))[0]; if (w) { S.profile.kg = w.kg; save(); render(); } break; }
    case 'genplan': {
      if (!aiReady('text')) break;
      const t = C.targets(S.profile); if (!t) break;
      const meals = await runAI('Planning a day…', () => L.mealPlan({ ...aiArgs('text'), targets: t, prefs: S.profile }));
      if (meals) { S.plan = { at: Date.now(), meals }; save(); closeOverlay(); render(); }
      break;
    }
    case 'logplanmeal': {
      const m = S.plan.meals[+d.mi];
      for (const x of m.items) addMeal({ ...x, src: 'plan', meal: MEALS.includes(m.name) ? m.name : mealNow() });
      save(); toast(`${m.name} logged`); break;
    }
    // more
    case 'aiprov': S.ai.provider = d.v === 'groq' ? 'groq' : 'openrouter'; ui.models = []; save(); render(); break;
    case 'loadmodels': {
      const c = aiCfg();
      try {
        ui.models = await L.listModels({ provider: c.provider, key: c.key });
        if (c.provider === 'groq') { // fill blanks with a sensible pick; the user can change it
          const pick = (re) => ui.models.find((m) => re.test(m.id))?.id || '';
          if (!S.ai.groqText) S.ai.groqText = pick(/gpt-oss-120b/) || pick(/llama.*70b/) || pick(/gpt-oss/) || pick(/qwen/) || ui.models[0]?.id || '';
          if (!S.ai.groqVision) S.ai.groqVision = ui.models.find((m) => m.vision)?.id || '';
          save();
        }
        render();
      } catch (err) { toast(err.message); }
      break;
    }
    case 'testai': {
      try { await L.chat({ ...aiArgs('text'), messages: [{ role: 'user', content: 'Reply with the single word: ok' }], maxTokens: 10 }); toast('Connected. The key and model work.'); }
      catch (err) { toast(err.message); }
      break;
    }
    case 'exmanage': openExManage(); break;
    case 'exedit': openExEdit(d.id); break;
    case 'exsave': {
      const x = exById(d.id), name = $('#en').value.trim();
      if (!name) { toast('Name needed'); break; }
      x.name = name; x.primary = $('#ep').value; x.secondary = [...document.querySelectorAll('[data-sec]:checked')].map((c) => c.dataset.sec).filter((m) => m !== x.primary);
      x.needs = [...document.querySelectorAll('[data-need]:checked')].map((c) => c.dataset.need);
      save(); openExManage(); break;
    }
    case 'exdel': if (confirm('Delete this exercise?')) { S.exercises = S.exercises.filter((x) => x.id !== d.id); save(); openExManage(); } break;
    case 'exportjson': download(`liftbook-${today()}.json`, JSON.stringify(exportable(), null, 1), 'application/json'); break;
    case 'exportcsv': download(`liftbook-workouts-${today()}.csv`, C.toCSV(S.sessions.filter((x) => x.done), S.exercises), 'text/csv'); break;
    case 'exportfood': download(`liftbook-food-${today()}.csv`, foodCSV(), 'text/csv'); break;
    case 'importjson': $('#file').click(); break;
    case 'reset': if (confirm('Erase all workouts, food, weights and settings on this device?') && confirm('This cannot be undone. Erase?')) { S = blank(); save(); await flush(); render(); toast('Erased'); } break;
  }
});

document.addEventListener('keydown', (e) => {
  const g = e.target.closest?.('g[data-m]');
  if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); mapSelect(g.dataset.m); }
});

document.addEventListener('focusin', (e) => {
  const t = e.target;
  if (t.dataset?.df && ui.draft) ui.dfocus = +t.dataset.si;
  if (t.dataset?.df || t.dataset?.cf) { try { t.select(); } catch (err) { /* not selectable */ } } // typing replaces the prefilled number
});
// Desktop keyboard: 1-5 switch sections, L opens the exercise picker, Esc closes sheets,
// Enter moves through set fields (and adds a set after the last), Ctrl/Cmd+Enter saves.
document.addEventListener('keydown', (e) => {
  const ov = $('#overlay'), open = !ov.hidden;
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && open && ui.draft) { e.preventDefault(); document.querySelector('[data-act="dsave"]')?.click(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape' && open) { const c = ov.querySelector('[data-act="dcancel"], [data-act="closeov"], [data-act="cancelai"]'); c ? c.click() : closeOverlay(); return; }
  const t = e.target;
  if (e.key === 'Enter' && open && ui.draft && t.dataset?.df) {
    e.preventDefault();
    const f = [...ov.querySelectorAll('[data-df]')], i = f.indexOf(t);
    if (i < f.length - 1) f[i + 1].focus();
    else { document.querySelector('[data-act="dadd"]')?.click(); const w = [...ov.querySelectorAll('[data-df="w"]')]; w.at(-1)?.focus(); }
    return;
  }
  if (e.key === 'Enter' && !open && t.dataset?.cf) {
    e.preventDefault(); const D = t.dataset;
    if (D.k === 's') { t.blur(); return; }
    if (D.cf === 'w') { document.querySelector(`[data-cf="r"][data-ex="${CSS.escape(D.ex)}"][data-k="d"][data-i="${D.i}"]`)?.focus(); return; }
    const row = ui.drafts[D.ex]?.[+D.i]; if (row) row.r = t.value;
    if (commitDraft(D.ex, D.ei, +D.i)) {
      const en = D.ei === '' ? todaySession()?.entries.find((x) => x.exId === D.ex) : entryAt(D.ei), last = en?.sets.at(-1);
      if (!(ui.drafts[D.ex] || []).length) (ui.drafts[D.ex] ||= []).push({ w: last?.w ?? '', r: last?.r ?? '', warm: false });
      render(); document.querySelector(`[data-cf="w"][data-ex="${CSS.escape(D.ex)}"][data-k="d"]`)?.focus();
    }
    return;
  }
  if (open || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable) return;
  const tabs = ['train', 'food', 'progress', 'more'];
  if (/^[1-4]$/.test(e.key)) { ui.tab = tabs[+e.key - 1]; ui.vb = null; render(); window.scrollTo(0, 0); }
  else if (e.key.toLowerCase() === 'l' && ui.tab === 'train') { e.preventDefault(); openPicker('log'); }
});
document.addEventListener('input', (e) => {
  const c = e.target; if (c.dataset?.cf && c.dataset.k === 'd') { const row = ui.drafts[c.dataset.ex]?.[+c.dataset.i]; if (row) row[c.dataset.cf] = c.value.replace(',', '.'); return; }
  const t = e.target;
  if (t.id === 'q') { $('#plist').innerHTML = pickerList(t.value); $('#aislot').innerHTML = aiexBtn(t.value); return; }
  if (t.id === 'fq') { $('#flist').innerHTML = foodList(t.value); $('#fslot').innerHTML = t.value.trim().length >= 2 ? `<button class="item aihelp" data-act="aifood"><span>✨ Ask AI to estimate “${esc(t.value.trim())}”</span><small>nutrition per portion</small></button>` : ''; return; }
  if (t.dataset.rv) {
    const [i, f] = t.dataset.rv.split(':'), x = ui.review.items[+i];
    if (f === 'name') { x.name = t.value; return; }
    const v = num(t.value); x[f] = Number.isFinite(v) ? v : 0;
    if (f === 'grams' && x.perG && x.grams > 0) {
      x.kcal = Math.round(x.perG.kcal * x.grams); x.p = Math.round(x.perG.p * x.grams * 10) / 10; x.c = Math.round(x.perG.c * x.grams * 10) / 10; x.f = Math.round(x.perG.f * x.grams * 10) / 10;
      const card = t.closest('.rv');
      for (const k of ['kcal', 'p', 'c', 'f']) card.querySelector(`[data-rv="${i}:${k}"]`).value = x[k];
    }
    return;
  }
  if (t.dataset.df && ui.draft) ui.draft.sets[+t.dataset.si][t.dataset.df] = t.value.replace(',', '.');
});

document.addEventListener('change', async (e) => {
  const cf = e.target; if (cf.dataset?.cf && cf.dataset.k === 's') {
    const en = entryAt(cf.dataset.ei), st = en?.sets[+cf.dataset.i]; if (!st) return;
    const cand = { ...st, [cf.dataset.cf]: cf.value.replace(',', '.') }, pr = parseRow(cand);
    if (pr.err) { toast(pr.err); render(); return; }
    en.sets[+cf.dataset.i] = pr.set; save(); render(); return;
  }
  const t = e.target, a = t.dataset.act;
  if (t.id === 'photo') {
    const f = t.files[0]; if (!f) return;
    const model = aiReady('vision'); if (!model) return;
    const r = await runAI('Reading your photo…', async () => L.foodFromPhoto({ ...aiArgs('vision'), dataUrl: await L.resizeImage(f) }));
    t.value = '';
    if (r) showReview(r.items, 'photo', r.dropped);
    return;
  }
  if (t.id === 'file') {
    const f = t.files[0]; if (!f) return;
    f.text().then((txt) => {
      let d; try { d = JSON.parse(txt); } catch (err) { toast('That is not valid JSON.'); return; }
      const bad = C.validate(d);
      if (bad) { toast(bad); return; }
      if (!confirm(`Replace everything on this device with ${d.sessions.length} workouts and ${(d.meals || []).length} food entries from the file?`)) return;
      const keep = S.ai; S = merge(d); S.ai = keep; save(); render(); toast(merge.dropped ? `Restored. Skipped ${merge.dropped} unreadable row(s).` : 'Restored');
    });
    t.value = ''; return;
  }
  if (t.dataset.prof) {
    const k = t.dataset.prof; let v = t.value;
    if (['age', 'cm', 'kg', 'proteinPerKg'].includes(k)) { const n = num(v); if (v !== '' && !Number.isFinite(n)) { toast('Numbers only'); render(); return; } v = v === '' ? '' : n; }
    if (k === 'proteinPerKg' && v !== '' && !(v >= 0.8 && v <= 3)) { toast('Protein: 0.8 to 3 g per kg'); render(); return; }
    if (k === 'meals') v = +v;
    S.profile[k] = v; save(); render(); return;
  }
  if (a === 'gymsel') { S.gymId = t.value; save(); render(); }
  else if (a === 'strex') { ui.strEx = t.value; render(); }
  else if (a === 'sched') { S.schedule[+t.dataset.i] = t.value || null; save(); }
  else if (a === 'unit') { S.settings.unit = t.value; save(); }
  else if (a === 'autorest') { S.settings.autoRest = +t.value; save(); }
  else if (a === 'indirect') { S.settings.indirect = t.checked; save(); }
  else if (a === 'cca') ui.coach.a = t.value;
  else if (a === 'ccb') ui.coach.b = t.value;
  else if (a === 'aikey') { S.ai[S.ai.provider === 'groq' ? 'groqKey' : 'key'] = t.value.trim(); save(); }
  else if (a === 'aivm') { S.ai[S.ai.provider === 'groq' ? 'groqVision' : 'visionModel'] = t.value.trim(); save(); }
  else if (a === 'aitm') { S.ai[S.ai.provider === 'groq' ? 'groqText' : 'textModel'] = t.value.trim(); save(); }
  else if (a === 'lo' || a === 'hi') {
    const n = Math.round(Number(t.value)), next = { ...S.settings, [a]: n };
    if (!(n >= 1 && n <= 60 && next.lo < next.hi)) { toast('Range must be whole numbers with low below high'); t.value = S.settings[a]; return; }
    S.settings = next; save();
  }
});

// ---------- start ----------
async function init() {
  try {
    db = await DB.open();
    const d = await DB.loadAll(db);
    const has = d.sessions.length || d.exercises.length || Object.keys(d.kv).length;
    if (has) S = merge({ ...d.kv, sessions: d.sessions, exercises: d.exercises, templates: d.templates, meals: d.meals, weights: d.weights, foods: d.foods });
    else { const old = legacy(); if (old) { S = old; await DB.saveAll(db, S); toast('Moved your earlier data into the new database'); } }
  } catch (e) {
    db = null; S = legacy() || blank();
    toast('Database unavailable here, using basic storage');
  }
  try { myStamp = localStorage.getItem(STAMP); } catch (e) { /* ignore */ }
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => { /* optional */ });
  setupCloud();
  window.__liftbook = { celebrate, cloud: () => cloud, b3: () => get3D(), get state() { return S; }, flush, save, pull: pullIfStale, openLogger, exportable, get db() { return !!db; } }; // for tests only
  render();
  await splashDone;
  const rec = recoveryFromHash();
  if (rec && cloud.configured) { history.replaceState(null, '', location.pathname + location.search); recoverySheet(rec); }
  else if (cloud.configured && !cloud.signedIn && !(navigator.webdriver && !localStorage.getItem('liftbook.supabase')) && !(() => { try { return localStorage.getItem(WELCOME_KEY); } catch (e) { return '1'; } })()) welcomeSheet();
  const sp = document.getElementById('splash');
  if (sp) { sp.classList.add('out'); setTimeout(() => sp.remove(), 450); }
}
const splashEl = document.getElementById('splash');
if (splashEl && navigator.webdriver) splashEl.remove(); // automated tests: no splash
else if (splashEl) { document.getElementById('splashq').textContent = randomQuote(); }
const splashDone = new Promise((r) => setTimeout(r, splashEl && !navigator.webdriver ? (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 150 : 1300) : 0));
init().catch((e) => { console.error(e); document.getElementById('splash')?.remove(); });
setTimeout(() => document.getElementById('splash')?.remove(), 5000); // never trap the user behind the loader
