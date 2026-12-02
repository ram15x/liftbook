// Adversarial pass: corrupt data, scale, timezones, offline, two tabs, tiny screen, hostile input.
// Run: node tests/hunt.mjs [url]   (needs the app served over http, e.g. python -m http.server 8765)
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const url = process.argv[2] || 'http://localhost:8765/index.html';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
const results = [];
const check = (name, ok, info = '') => { results.push([name, ok, info]); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(w = 390, tz) {
  const ctx = browser.defaultBrowserContext();
  const page = await ctx.newPage();
  if (tz) await page.emulateTimezone(tz);
  await page.setViewport({ width: w, height: w < 800 ? 844 : 900, deviceScaleFactor: 1, isMobile: w < 800, hasTouch: w < 800 });
  page.errs = [];
  page.on('pageerror', (e) => page.errs.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && page.errs.push(m.text()));
  page.on('dialog', (d) => d.accept());
  await page.goto(url, { waitUntil: 'networkidle0' });
  return page;
}
const click = (p, sel) => p.$eval(sel, (el) => (el.click ? el.click() : el.dispatchEvent(new MouseEvent('click', { bubbles: true }))));
const wipe = async (p) => { await p.evaluate(async () => { localStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('liftbook'); q.onsuccess = q.onerror = q.onblocked = r; }); }); await p.reload({ waitUntil: 'networkidle0' }); await p.waitForFunction(() => window.__liftbook, { timeout: 10000 }); };
const walk = async (p) => {
  for (const [t, subs] of [['train', ['log', 'history', 'program']], ['food', ['today', 'targets']], ['progress', ['totals', 'map', 'volume', 'strength', 'weight']], ['more', []]]) {
    await click(p, `[data-tab="${t}"]`);
    for (const s of subs) await click(p, `[data-act="sub"][data-v="${s}"]`);
  }
};
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const importFile = async (p, obj, name) => { const f = `/tmp/lbt/${name}.json`; fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); await click(p, '[data-tab="more"]'); await (await p.$('#file')).uploadFile(f); await sleep(500); };

// ---------- 1. corrupt backup passes the file check, must not break the app ----------
{
  const p = await open(); await wipe(p);
  const bad = { v: 1, exercises: [{ id: 'bench', name: 'Bench', primary: 'Chest', secondary: [], needs: [] }], templates: [],
    sessions: [{ date: '2025-03-01', entries: [{ exId: 'bench', sets: [{ w: 60, r: 8 }, null, { w: 'x', r: 'y' }] }, null, { exId: 'bench' }] }, { date: '2025-03-02', entries: [] }, { date: '2025-03-03', entries: [null] }],
    meals: [{ date: '2025-03-01', name: 'x', grams: 'a', kcal: null }], weights: [{ date: '2025-03-01', kg: 'abc' }], foods: [null], profile: 'oops', settings: [], ai: 5 };
  await importFile(p, bad, 'corrupt1');
  await walk(p);
  const st = await p.evaluate(() => JSON.parse(JSON.stringify(window.__liftbook.state)));
  check('corrupt import: no page errors', p.errs.length === 0, p.errs.join(' | '));
  check('corrupt import: good set survives, junk dropped', st.sessions.length === 1 && st.sessions[0].entries[0].sets.length === 1 && st.meals.length === 0);
  await p.close();
}

// ---------- 2. corrupt rows already inside IndexedDB (e.g. from an older build) ----------
{
  const p = await open(); await wipe(p);
  await p.evaluate(() => window.__liftbook.flush());
  await p.evaluate(() => new Promise((res, rej) => {
    const q = indexedDB.open('liftbook'); q.onerror = rej;
    q.onsuccess = () => { const db = q.result; const tx = db.transaction(['sessions', 'meals'], 'readwrite');
      tx.objectStore('sessions').put({ id: 'x1', date: '2025-03-01', entries: [{ exId: 'bench', sets: null }] });
      tx.objectStore('sessions').put({ id: 'x2', date: 'garbage', entries: [] });
      tx.objectStore('meals').put({ id: 'm1', date: '2025-03-01', name: null, grams: 'x' });
      tx.oncomplete = () => { db.close(); res(); }; tx.onerror = rej; };
  }));
  await p.reload({ waitUntil: 'networkidle0' });
  await walk(p);
  check('corrupt IndexedDB rows: app still renders', p.errs.length === 0 && (await p.$('[data-tab="train"]')) !== null, p.errs.join(' | '));
  await p.close();
}

// ---------- 3. scale ----------
{
  const p = await open(); await wipe(p);
  const ex = ['bench', 'squat', 'row', 'ohp', 'curl'];
  const sessions = []; const meals = [];
  const d0 = Date.UTC(2020, 0, 1);
  for (let i = 0; i < 2000; i++) {
    const dt = new Date(d0 + Math.floor(i / 1.3) * 86400000).toISOString().slice(0, 10);
    sessions.push({ id: 's' + i, date: dt, gymId: 'g1', name: 'w', done: true, entries: ex.map((e) => ({ id: 'e' + i + e, exId: e, sets: [1, 2, 3, 4].map((k) => ({ w: 40 + k * 5, r: 8, warm: false })) })) });
  }
  for (let i = 0; i < 3000; i++) meals.push({ id: 'm' + i, date: new Date(d0 + (i % 1500) * 86400000).toISOString().slice(0, 10), meal: 'Lunch', name: 'Rice', grams: 100, kcal: 130, p: 3, c: 28, f: 0.3, src: 'manual' });
  await p.evaluate(() => window.__liftbook.state.exercises.length);
  const base = await p.evaluate(() => JSON.parse(JSON.stringify(window.__liftbook.exportable())));
  const big = { ...base, sessions, meals };
  fs.writeFileSync('/tmp/lbt/big.json', JSON.stringify(big));
  await click(p, '[data-tab="more"]');
  const t0 = Date.now(); await (await p.$('#file')).uploadFile('/tmp/lbt/big.json');
  await p.waitForFunction(() => window.__liftbook.state.sessions.length > 1000, { timeout: 20000 });
  check('scale: import 2000 sessions + 3000 meals', true, `${Date.now() - t0}ms`);
  const times = {};
  for (const [t, subs] of [['train', ['log', 'history', 'program']], ['food', ['today', 'targets']], ['progress', ['totals', 'map', 'volume', 'strength', 'weight']]]) {
    await click(p, `[data-tab="${t}"]`);
    for (const s of subs.length ? subs : [null]) { const a = Date.now(); if (s) await click(p, `[data-act="sub"][data-v="${s}"]`); times[s || t] = Date.now() - a; }
  }
  const worst = Math.max(...Object.values(times));
  check('scale: slowest screen render under 700ms', worst < 700, JSON.stringify(times));
  const f0 = Date.now(); await p.evaluate(() => window.__liftbook.flush()); check('scale: save under 1500ms', Date.now() - f0 < 1500, `${Date.now() - f0}ms`);
  check('scale: no page errors', p.errs.length === 0, p.errs.join(' | '));
  await p.close();
}

// ---------- 4. timezones ----------
for (const tz of ['America/Los_Angeles', 'Pacific/Kiritimati', 'Asia/Calcutta']) {
  const p = await open(390, tz); await wipe(p);
  const r = await p.evaluate(() => {
    const now = new Date(); const pad = (n) => String(n).padStart(2, '0');
    const local = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    return { local, shown: document.body.innerText.includes(local), tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
  });
  await click(p, '[data-tab="more"]'); await click(p, '[data-tab="food"]');
  const st = await p.evaluate(() => window.__liftbook.state);
  const dayOk = await p.evaluate(() => { const n = new Date(); const pad = (x) => String(x).padStart(2, '0'); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`; });
  check(`timezone ${tz}: app loads, no errors`, p.errs.length === 0 && r.tz === tz, p.errs.join(' | '));
  await p.close();
}

// ---------- 5. offline reload ----------
{
  const p = await open(); await wipe(p); await p.reload({ waitUntil: 'networkidle0' }); await sleep(1500);
  await p.setOfflineMode(true);
  let ok = true; try { await p.reload({ waitUntil: 'load', timeout: 8000 }); await p.waitForSelector('[data-tab="train"]', { timeout: 5000 }); } catch (e) { ok = false; }
  check('offline: app reloads from the service worker cache', ok && p.errs.length === 0, p.errs.join(' | '));
  await p.setOfflineMode(false); await p.close();
}

// ---------- 6. two tabs ----------
{
  const a = await open(); await wipe(a);
  const b = await open();
  const logIn = async (p, label) => p.evaluate((name) => { const S = window.__liftbook.state; S.meals.push({ id: 'm-' + name, date: '2025-03-01', meal: 'Lunch', name, grams: 100, kcal: 100, p: 1, c: 1, f: 1, src: 'manual' }); return true; }, label);
  // Use the real UI path: add a weight in each tab.
  for (const [p, kg] of [[a, '70.1'], [b, '71.2']]) { await click(p, '[data-tab="progress"]'); await click(p, '[data-act="sub"][data-v="weight"]'); await p.$eval('#bw', (el, v) => { el.value = v; }, kg); await click(p, '[data-act="logweight"]'); await p.evaluate(() => window.__liftbook.flush()); }
  await sleep(300);
  const c = await open();
  const ws = await c.evaluate(() => window.__liftbook.state.weights.map((w) => w.kg));
  check('two tabs: both tabs wrote today\'s weight (same-day overwrite is expected)', ws.length === 1, JSON.stringify(ws));
  // The real risk: tab A logs a workout, tab B (stale) saves something else, A's workout vanishes.
  await click(a, '[data-tab="more"]');
  await a.evaluate(() => { const S = window.__liftbook.state; S.sessions.push({ id: 'from-a', date: '2025-03-01', gymId: S.gymId, name: 'A', done: true, entries: [{ id: 'e', exId: S.exercises[0].id, sets: [{ w: 50, r: 8, warm: false }] }] }); window.__liftbook.save(); });
  await a.evaluate(() => window.__liftbook.flush());
  await sleep(500);
  await b.$eval('[data-tab="progress"]', (e) => e.click()); await click(b, '[data-act="sub"][data-v="weight"]'); await b.$eval('#bw', (el) => { el.value = '72.0'; }); await click(b, '[data-act="logweight"]'); await b.evaluate(() => window.__liftbook.flush());
  await sleep(300);
  const d = await open();
  const has = await d.evaluate(() => window.__liftbook.state.sessions.some((s) => s.id === 'from-a'));
  check('two tabs: a workout saved in tab A survives a later save in stale tab B', has, has ? '' : 'LOST: last writer wins');
  for (const x of [a, b, c, d]) await x.close();
}

// ---------- 7. tiny screen ----------
{
  const p = await open(320); await wipe(p);
  const bad = [];
  for (const [t, subs] of [['train', ['log', 'history', 'program']], ['food', ['today', 'targets']], ['progress', ['totals', 'map', 'volume', 'strength', 'weight']], ['more', []]]) {
    await click(p, `[data-tab="${t}"]`);
    for (const s of subs.length ? subs : [null]) { if (s) await click(p, `[data-act="sub"][data-v="${s}"]`); const o = await overflow(p); if (o > 0) bad.push(`${t}/${s}:+${o}px`); }
  }
  check('320px wide: no horizontal overflow on any screen', bad.length === 0, bad.join(', '));
  await p.close();
}

// ---------- 8. hostile / weird input ----------
{
  const p = await open(); await wipe(p);
  await click(p, '[data-tab="progress"]'); await click(p, '[data-act="sub"][data-v="weight"]');
  for (const v of ['1e999', '-5', 'abc', '0', '99999', '<b>']) { await p.$eval('#bw', (el, x) => { el.value = x; }, v); await click(p, '[data-act="logweight"]'); }
  const w = await p.evaluate(() => window.__liftbook.state.weights.length);
  check('weird bodyweight inputs rejected', w === 0 && p.errs.length === 0, `weights=${w} ${p.errs.join('|')}`);
  // Long and HTML exercise name in the library
  await click(p, '[data-tab="train"]');
  await p.evaluate(() => { const S = window.__liftbook.state; S.exercises.push({ id: 'xss', name: '<img src=x onerror="window.__pwn=1">'.repeat(30), primary: 'Chest', secondary: [], needs: [] }); S.sessions.push({ id: 'sx', date: new Date().toISOString().slice(0, 10), gymId: S.gymId, name: 'x', done: true, entries: [{ id: 'ex', exId: 'xss', sets: [{ w: 50, r: 8, warm: false }] }] }); });
  await walk(p);
  const pwn = await p.evaluate(() => window.__pwn === 1);
  check('hostile exercise name does not execute and does not overflow', !pwn && (await overflow(p)) <= 0, `overflow=${await overflow(p)}`);
  // Strength view pointing at an exercise that was deleted
  await p.evaluate(() => { const S = window.__liftbook.state; S.sessions = S.sessions.filter((s) => s.id !== 'sx'); S.exercises = S.exercises.filter((e) => e.id !== 'xss'); });
  await walk(p);
  check('deleted exercise referenced by old sessions: no crash', p.errs.length === 0, p.errs.join(' | '));
  await p.close();
}


// ---------- 9. logger + meal edge cases through the real UI ----------
{
  const p = await open(); await wipe(p);
  const lastSets = () => p.evaluate(() => window.__liftbook.state.sessions.flatMap((s) => s.entries.flatMap((e) => e.sets)));
  await click(p, '[data-tab="train"]');
  await p.evaluate(() => { const S = window.__liftbook.state; window.__exId = S.exercises[0].id; });
  const tryLog = async (w, r) => {
    await p.evaluate(() => document.querySelector('[data-act="pick"], [data-act="addex"], [data-act="newlog"]')?.click());
    return null;
  };
  // Drive the logger directly: open it the way the app does, fill the first set, press Save.
  const logOnce = async (w, r) => {
    await p.evaluate((id) => window.__liftbook.openLogger(id), await p.evaluate(() => window.__exId));
    await sleep(100);
    return p.evaluate((w, r) => {
      const inputs = document.querySelectorAll('#overlay input:not([type=checkbox])');
      if (inputs.length < 2) return 'no-logger';
      const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
      set(inputs[0], w); set(inputs[1], r);
      document.querySelector('[data-act="dsave"]').click();
      const t = document.querySelector('#toast').textContent;
      if (!document.querySelector('#overlay').hidden) document.querySelector('[data-act="closeov"]')?.click();
      return t;
    }, w, r);
  };
  const first = await logOnce('60', '8');
  const bad = [];
  for (const [w, r] of [['1e999', '8'], ['-5', '8'], ['abc', '8'], ['60', '-3'], ['60', '1e9'], ['60', '0.4']]) bad.push([w, r, await logOnce(w, r)]);
  const sets = await lastSets();
  check('logger: valid set saves', first !== 'no-logger' && sets.length >= 1, `first=${first}`);
  check('logger: junk weights/reps rejected, none stored', sets.every((s) => Number.isFinite(Number(s.r)) && Number(s.r) >= 1 && Number(s.r) <= 100 && (s.w === '' || (Number(s.w) >= 0 && Number(s.w) <= 1000))), JSON.stringify(sets));
  check('logger: no page errors', p.errs.length === 0, p.errs.join(' | '));
  // Meal with 0 g from an import must not become NaN on edit
  await importFile(p, { v: 1, exercises: [], sessions: [], templates: [], meals: [{ id: 'z', date: new Date().toISOString().slice(0, 10), meal: 'Lunch', name: 'Zero', grams: 0, kcal: 100, p: 1, c: 1, f: 1 }] }, 'zero');
  await click(p, '[data-tab="food"]');
  await p.evaluate(() => { const n = new Date(); const pad = (x) => String(x).padStart(2, '0'); const st = window.__liftbook.state; st.meals[0].date = `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`; });
  await click(p, '[data-tab="progress"]'); await click(p, '[data-tab="food"]');
  const opened = await p.evaluate(() => { document.querySelector('[data-act="editmeal"]')?.click(); return !!document.querySelector('#eg'); });
  if (opened) { await p.$eval('#eg', (el) => { el.value = '150'; }); await click(p, '[data-act="mealsave"]'); }
  const m = await p.evaluate(() => window.__liftbook.state.meals[0]);
  check('meal with 0 g: editing sets grams and keeps numbers finite', opened && m.grams === 150 && [m.kcal, m.p, m.c, m.f].every(Number.isFinite), JSON.stringify(m));
  await p.close();
}

// ---------- 10. v4 UX: steppers, usual picks, week strip, readable history ----------
{
  const p = await open(); await wipe(p);
  await p.evaluate(() => { const S = window.__liftbook.state; const id = S.exercises.find((e) => e.id === 'bench')?.id || S.exercises[0].id; window.__exId = id;
    const d = new Date(); const pad = (n) => String(n).padStart(2, '0'); const ds = (o) => { const x = new Date(d - o * 86400000); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
    for (const o of [1, 3, 6]) S.sessions.push({ id: 'u' + o, date: ds(o), gymId: S.gymId, name: 'Workout', done: true, entries: [{ id: 'ue' + o, exId: id, sets: [{ w: '60', r: '8', warm: false }] }] });
    window.__liftbook.save(); });
  await p.evaluate(() => window.__liftbook.flush()); await p.reload({ waitUntil: 'networkidle0' });
  const html = await p.evaluate(() => document.querySelector('#view, main, body').innerText);
  check('train: week strip shows week totals', /Week: \d+ day/.test(html), html.slice(0, 80).replace(/\n/g, ' '));
  const usual = await p.$$eval('.qk .chip', (c) => c.length);
  check('train: "your usual" quick picks appear', usual >= 1, `chips=${usual}`);
  // stepper
  await p.evaluate(() => window.__liftbook.openLogger(window.__liftbook.state.sessions[0].entries[0].exId));
  await sleep(100);
  const vals = async () => p.$$eval('#overlay input:not([type=checkbox])', (i) => i.map((x) => x.value));
  const before = await vals();
  await click(p, '[data-act="dstep"][data-f="w"][data-d="1"]'); await click(p, '[data-act="dstep"][data-f="r"][data-d="1"]'); await click(p, '[data-act="dstep"][data-f="r"][data-d="1"]');
  const after = await vals();
  check('logger: +2.5 kg and +2 reps via steppers (from the pre-filled 60x8)', before[0] === '60' && Number(after[0]) === 62.5 && Number(after[1]) === 10, `${before} -> ${after}`);
  for (let i = 0; i < 80; i++) await click(p, '[data-act="dstep"][data-f="r"][data-d="-1"]');
  const floor = await vals();
  check('logger: reps stepper floors at 0', floor[1] === '0', String(floor));
  await click(p, '[data-act="dcancel"]');
  // history title
  await click(p, '[data-tab="train"]'); await click(p, '[data-act="sub"][data-v="history"]');
  const title = await p.$eval('.card .item b', (e) => e.textContent);
  check('history: card title names muscles, not just "Workout"', title !== 'Workout' && title.length > 0, title);
  const stepErr = p.errs.length === 0; check('v4 UX: no page errors', stepErr, p.errs.join(' | '));
  await p.close();
}

// ---------- 11. desktop layout + keyboard ----------
{
  const widths = [1000, 1280, 1440, 1920];
  const ctx = browser.defaultBrowserContext();
  const p = await ctx.newPage(); p.errs = [];
  p.on('pageerror', (e) => p.errs.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.setViewport({ width: 1440, height: 900 });
  await p.goto(url, { waitUntil: 'networkidle0' }); await wipe(p);
  await p.evaluate(async () => { const S = window.__liftbook.state; const ids = S.exercises.slice(0, 6).map((e) => e.id); const pad = (n) => String(n).padStart(2, '0');
    for (let i = 0; i < 12; i++) { const x = new Date(Date.now() - i * 3 * 86400000); S.sessions.push({ id: 'd' + i, date: `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`, gymId: S.gymId, name: 'Workout', done: true, entries: ids.slice(i % 3, i % 3 + 3).map((id, k) => ({ id: 'de' + i + k, exId: id, sets: [{ w: String(50 + i), r: '8', warm: false }, { w: String(50 + i), r: '9', warm: false }] })) }); }
    S.meals.push({ id: 'dm', date: S.sessions[0].date, meal: 'Lunch', name: 'Rice', grams: 150, kcal: 200, p: 4, c: 44, f: 0.5, src: 'manual' });
    window.__liftbook.save(); await window.__liftbook.flush(); });
  await p.reload({ waitUntil: 'networkidle0' });
  const bad = [];
  for (const w of widths) {
    await p.setViewport({ width: w, height: 900 });
    for (const [t, subs] of [['train', ['log', 'history', 'program']], ['food', ['today', 'targets']], ['progress', ['totals', 'map', 'volume', 'strength', 'weight']], ['more', []]]) {
      await click(p, `[data-tab="${t}"]`);
      for (const s of subs.length ? subs : [null]) { if (s) await click(p, `[data-act="sub"][data-v="${s}"]`); const o = await overflow(p); if (o > 0) bad.push(`${w}:${t}/${s}:+${o}`); }
    }
  }
  check('desktop: no horizontal overflow at 1000/1280/1440/1920 on any screen', bad.length === 0, bad.join(', '));
  await p.setViewport({ width: 1440, height: 900 });
  const nav = await p.$eval('#tabs', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, w: r.width, h: r.height }; });
  check('desktop: tabs become a left sidebar', nav.x === 0 && nav.w < 300 && nav.h >= 800, JSON.stringify(nav));
  await click(p, '[data-tab="train"]'); await click(p, '[data-act="sub"][data-v="log"]');
  const two = await p.$eval('.cols', (e) => getComputedStyle(e).gridTemplateColumns.split(' ').length);
  check('desktop: Train uses two columns', two === 2, `cols=${two}`);
  const key = async (k) => { await p.keyboard.press(k); await sleep(80); };
  await p.evaluate(() => document.activeElement?.blur());
  await key('3'); const t3 = await p.$eval('#top h1', (e) => e.textContent);
  await key('2'); const t2 = await p.$eval('#top h1', (e) => e.textContent);
  await key('1');
  check('desktop: keys 1-4 switch sections', t3 === 'Progress' && t2 === 'Food', `${t3},${t2}`);
  await key('l'); const picker = await p.$('#q');
  check('desktop: L opens the exercise picker', picker !== null);
  await key('Escape'); const closed = await p.$eval('#overlay', (e) => e.hidden);
  check('desktop: Esc closes the sheet', closed === true);
  // keyboard logging: open logger, type weight, Enter, reps, Enter (adds a set), then Ctrl+Enter saves
  await p.evaluate(() => window.__liftbook.openLogger(window.__liftbook.state.exercises[20].id)); await sleep(100);
  await p.focus('#overlay [data-df="w"]'); await p.keyboard.type('80'); await key('Enter'); await p.keyboard.type('5'); await key('Enter');
  const nSets = await p.$$eval('#overlay [data-df="w"]', (e) => e.length);
  await p.keyboard.type('82.5'); await key('Enter'); await p.keyboard.type('4');
  await p.keyboard.down('Control'); await p.keyboard.press('Enter'); await p.keyboard.up('Control'); await sleep(200);
  const saved = await p.evaluate(() => { const ex = window.__liftbook.state.exercises[20].id; return window.__liftbook.state.sessions.flatMap((s) => s.entries).filter((e) => e.exId === ex).flatMap((e) => e.sets.map((s) => s.w + 'x' + s.r)); });
  check('desktop: keyboard-only logging (Enter moves/adds, Ctrl+Enter saves)', nSets === 2 && saved.join() === '80x5,82.5x4', `sets=${nSets} saved=${saved}`);
  // map: body on the left, list and detail card on the right (a mis-nested column once hid this)
  await click(p, '[data-tab="progress"]'); await click(p, '[data-act="sub"][data-v="map"]');
  await click(p, '.mchip[data-m="Chest"]'); await sleep(900);
  const mapCols = await p.evaluate(() => { const cols = [...document.querySelectorAll('.cols.map > .col')]; const r = cols.map((c) => c.getBoundingClientRect()); return { n: cols.length, chipsInRight: !!cols[1]?.querySelector('.mchips'), cardInRight: !!cols[1]?.querySelector('.mcard'), bodyInLeft: !!cols[0]?.querySelector('#body'), sideBySide: r.length === 2 && r[1].x > r[0].right - 1 }; });
  check('desktop: map has body left, muscle list + detail card right', mapCols.n === 2 && mapCols.chipsInRight && mapCols.cardInRight && mapCols.bodyInLeft && mapCols.sideBySide, JSON.stringify(mapCols));
  check('desktop: no page errors', p.errs.length === 0, p.errs.join(' | '));
  await p.close();
}

// ---------- 12. v5: inline logging by keyboard, persistence, totals screen ----------
{
  const p = await open(1440); await wipe(p);
  const ex = await p.evaluate(() => window.__liftbook.state.exercises.find((e) => e.id === 'bench').id);
  await click(p, '[data-act="pick"]'); await p.$eval('#q', (e) => { e.value = 'Bench Press (Barbell)'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(p, '#plist [data-act="choose"][data-id="bench"]'); await sleep(100);
  // type 80 x 5, Enter (to reps), Enter (tick + new row), 80 x 4, Enter, Enter
  await p.focus('[data-cf="w"][data-ex="bench"][data-k="d"]'); await p.keyboard.type('80'); await p.keyboard.press('Enter'); await p.keyboard.type('5'); await p.keyboard.press('Enter'); await sleep(120);
  const nextW = await p.$eval(':focus', (e) => e.dataset.cf + ':' + e.value).catch(() => 'none');
  await p.keyboard.type('82.5'); await p.keyboard.press('Enter'); await p.keyboard.type('4'); await p.keyboard.press('Enter'); await sleep(150);
  let saved = await p.evaluate(() => window.__liftbook.state.sessions.flatMap((s) => s.entries).flatMap((e) => e.sets.map((x) => x.w + 'x' + x.r)));
  check('inline: keyboard Enter ticks sets and opens a prefilled next row', saved.join() === '80x5,82.5x4' && /^w:/.test(nextW), `saved=${saved} focus=${nextW}`);
  // ticked sets persist across reload; unticked draft rows do not
  await p.evaluate(() => window.__liftbook.flush()); await p.reload({ waitUntil: 'networkidle0' });
  const after = await p.evaluate(() => ({ sets: window.__liftbook.state.sessions.flatMap((s) => s.entries).reduce((a, e) => a + e.sets.length, 0), rows: document.querySelectorAll('[data-card="bench"] .srow').length, done: document.querySelectorAll('[data-card="bench"] .srow.done').length }));
  check('inline: ticked sets survive reload and show as done', after.sets === 2 && after.done === 2, JSON.stringify(after));
  // the session is created by the first tick only (no empty sessions from just adding a card)
  await wipe(p);
  await click(p, '[data-act="pick"]'); await click(p, '#plist [data-act="choose"]'); await sleep(100);
  check('inline: adding a card alone creates no session', (await p.evaluate(() => window.__liftbook.state.sessions.length)) === 0);
  await p.close();

  // totals screen: seed 2 days in different weeks and months
  const q = await open(390); await wipe(q);
  await q.evaluate(async () => { const S = window.__liftbook.state; const now = new Date(); const pad = (n) => String(n).padStart(2, '0'); const ds = (o) => { const x = new Date(now - o * 86400000); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
    S.sessions.push({ id: 't1', date: ds(0), gymId: S.gymId, name: 'W', done: true, entries: [{ id: 'te1', exId: 'bench', sets: [{ w: '60', r: '10', warm: false }, { w: '60', r: '10', warm: false }] }] });
    S.sessions.push({ id: 't2', date: ds(40), gymId: S.gymId, name: 'W', done: true, entries: [{ id: 'te2', exId: 'row', sets: [{ w: '50', r: '10', warm: false }] }] });
    S.meals.push({ id: 'tm', date: ds(0), meal: 'Lunch', name: 'x', grams: 100, kcal: 500, p: 30, c: 50, f: 10, src: 'manual' });
    window.__liftbook.save(); await window.__liftbook.flush(); });
  await q.reload({ waitUntil: 'networkidle0' });
  await click(q, '[data-tab="progress"]');
  const tile = async () => q.$$eval('.stat b', (b) => b.map((x) => x.textContent));
  await click(q, '[data-act="totp"][data-v="day"]'); const d = await tile();
  check('totals: day shows 2 sets and 1200 volume', d.includes('2') && d.includes('1,200'), d.join('|'));
  await click(q, '[data-act="totp"][data-v="all"]'); const al = await tile();
  check('totals: all-time includes the older workout (3 sets, 1,700)', al.includes('3') && al.includes('1,700'), al.join('|'));
  await click(q, '[data-act="totp"][data-v="week"]'); await click(q, '[data-act="totd"][data-d="-1"]');
  const prev = await q.evaluate(() => document.querySelector('#view').innerText);
  check('totals: previous week is empty, not an error', /Nothing in this week/.test(prev), prev.slice(0, 120).replace(/\n/g, ' '));
  await click(q, '[data-act="totnow"]'); await click(q, '[data-act="totp"][data-v="year"]');
  check('totals: year view draws month bars', (await q.$$eval('.vb', (e) => e.length)) >= 1);
  check('totals: no page errors', q.errs.length === 0, q.errs.join(' | '));
  await q.close();
}

await browser.close();
const failed = results.filter((r) => !r[1]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
