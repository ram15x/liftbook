// End-to-end check in headless Chrome at phone size. Run: node tests/e2e.mjs <url> <photo.jpg>
// OpenRouter and Open Food Facts are mocked (request interception): this proves OUR handling of their
// responses, not that the real services answer in this shape or allow browser calls.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const url = process.argv[2] || 'http://localhost:8765/index.html';
const photo = process.argv[3] || '/tmp/lbt/plate.jpg';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push('console: ' + m.text()));
page.on('dialog', (d) => d.accept());

// ---- mocks ----
let forceStatus = null;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
await page.setRequestInterception(true);
page.on('request', (req) => {
  const u = req.url();
  if (!/openrouter\.ai|openfoodfacts\.org/.test(u)) return req.continue();
  if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS });
  const json = (obj, status = 200) => req.respond({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(obj) });
  if (u.includes('/models')) return json({ data: [
    { id: 'vendor/vision-free:free', name: 'Vision Free', architecture: { input_modalities: ['text', 'image'] }, pricing: { prompt: '0', completion: '0' } },
    { id: 'vendor/text-paid', name: 'Text Paid', architecture: { input_modalities: ['text'] }, pricing: { prompt: '0.000001', completion: '0.000002' } }] });
  if (u.includes('openfoodfacts')) {
    return u.includes('00000000') ? json({ status: 'failure' }, 404) : json({ status: 'success', product: { product_name: 'Rolled Oats', brands: 'Acme', serving_size: '40 g', nutriments: { 'energy-kcal_100g': 370, proteins_100g: 13, carbohydrates_100g: 60, fat_100g: 7 } } });
  }
  const body = JSON.parse(req.postData() || '{}');
  const prompt = JSON.stringify(body.messages);
  if (forceStatus) return json({ error: { message: 'Rate limit exceeded' } }, forceStatus);
  const reply = (content) => json({ choices: [{ message: { content } }] });
  if (prompt.includes('image_url')) return reply('Here is what I see:\n```json\n{"items":[{"name":"Steamed rice","grams":180,"kcal":234,"protein_g":4.5,"carbs_g":51,"fat_g":0.5},{"name":"<img src=x onerror=\\"window.__pwned=1\\">","grams":100,"kcal":500,"protein_g":1,"carbs_g":1,"fat_g":1},{"name":"junk","grams":-3,"kcal":1,"protein_g":1,"carbs_g":1,"fat_g":1}]}\n```');
  if (prompt.includes('Plan one day')) return reply('{"meals":[{"name":"Breakfast","items":[{"name":"Idli","grams":200,"kcal":260,"protein_g":8,"carbs_g":54,"fat_g":1}]},{"name":"Lunch","items":[{"name":"Chicken curry","grams":200,"kcal":330,"protein_g":30,"carbs_g":8,"fat_g":20},{"name":"Rice","grams":200,"kcal":260,"protein_g":5,"carbs_g":57,"fat_g":0.5}]}]}');
  if (prompt.includes('single word')) return reply('ok');
  if (prompt.includes('The user ate')) return reply('{"items":[{"name":"Roti","grams":80,"kcal":240,"protein_g":8,"carbs_g":46,"fat_g":3}]}');
  return reply('I cannot help with that.');
});

const click = (sel) => page.$eval(sel, (el) => (el.click ? el.click() : el.dispatchEvent(new MouseEvent('click', { bubbles: true }))));
const tab = (t) => click(`[data-tab="${t}"]`);
const sub = (k, v) => click(`[data-act="sub"][data-k="${k}"][data-v="${v}"]`);
const state = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__liftbook.state)));
const flush = () => page.evaluate(() => window.__liftbook.flush());
const shot = (n) => page.screenshot({ path: `/tmp/lbt/${n}.png` });
const setVal = (sel, v) => page.$eval(sel, (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, String(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (sel) => page.$eval(sel, (e) => e.textContent);
const toast = () => page.$eval('#toast', (e) => e.textContent);
const waitToast = (re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#toast').textContent), {}, re.source);
async function fresh() {
  await page.evaluate(async () => { localStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('liftbook'); q.onsuccess = q.onerror = q.onblocked = r; }); });
  await page.reload({ waitUntil: 'networkidle0' });
}

await page.goto(url, { waitUntil: 'networkidle0' });
await fresh();
assert.equal(await page.evaluate(() => window.__liftbook.db), true, 'IndexedDB in use');

// ================= GYMS + EQUIPMENT =================
await tab('more');
await click('[data-act="gymmanage"]'); await click('[data-act="gymadd"]');
await setVal('#gn', 'College');
for (const id of ['dumbbell', 'bench']) await click(`[data-eq="${id}"]`);
await shot('20-gym-edit');
await click('[data-act="gymsave"]'); await click('[data-act="closeov"]');
let s = await state();
assert.equal(s.gyms.length, 2);
const college = s.gyms[1];
assert.deepEqual([...college.equip].sort(), ['bench', 'dumbbell']);
assert.equal(s.gymId, college.id, 'new gym becomes current');
await tab('train'); await click('[data-act="pick"]');
let names = await page.$$eval('#plist .item[data-act="choose"] span', (e) => e.map((x) => x.textContent));
assert.ok(names.includes('Dumbbell Bench Press'));
assert.ok(names.includes('Push-up'), 'bodyweight exercises need nothing');
assert.ok(!names.includes('Bench Press (Barbell)') && !names.includes('Leg Press'), 'equipment filter hides what this gym lacks');
await click('[data-act="showall"]');
names = await page.$$eval('#plist .item[data-act="choose"] span', (e) => e.map((x) => x.textContent));
assert.ok(names.includes('Leg Press'), 'show all reveals the rest');
await click('[data-act="closeov"]');
await setVal('[data-act="gymsel"]', 'g1'); // back to the fully equipped gym
assert.equal((await state()).gymId, 'g1');

// ================= SPLIT (now under Train > Program) + START TODAY'S PLAN =================
await tab('more'); await click('[data-act="goto"][data-sub="program"]');
await click('[data-act="preset"][data-i="0"]');
s = await state();
assert.equal(s.templates.length, 3);
assert.equal(s.schedule.filter(Boolean).length, 6);
await sub('train', 'log');
const dow = await page.evaluate(() => (new Date().getDay() + 6) % 7);
const todayTpl = s.templates.find((t) => t.id === s.schedule[dow]);
if (todayTpl) {
  await click('[data-act="starttpl"]');
  assert.equal(await page.$$eval('.card.ex', (r) => r.length), todayTpl.ex.length, "Start today's plan adds one card per template exercise");
  assert.equal((await state()).sessions.length, 0, 'cards alone save nothing until a set is ticked');
  for (const id of todayTpl.ex) await click(`[data-act="cremove"][data-ex="${id}"]`);
  assert.equal(await page.$$eval('.card.ex', (r) => r.length), 0);
}

// ================= LOG: inline cards, tick each set =================
const pickEx = async (query, id) => { await click('[data-act="pick"]'); await setVal('#q', query); await click(`#plist [data-act="choose"][data-id="${id}"]`); };
const draft = (ex, i, f) => `[data-cf="${f}"][data-ex="${ex}"][data-k="d"][data-i="${i}"]`;
const tickD = (ex, i = 0) => click(`[data-act="ctick"][data-ex="${ex}"][data-k="d"][data-i="${i}"]`);
await pickEx('Bench Press (Barbell)', 'bench');
assert.equal(await page.$$eval('[data-card="bench"] .srow', (r) => r.length), 1, 'no history: one empty row');
await setVal(draft('bench', 0, 'w'), 20); await setVal(draft('bench', 0, 'r'), 10);
await click('[data-act="cwarm"][data-ex="bench"][data-k="d"][data-i="0"]');
assert.equal((await state()).sessions.length, 0, 'typing alone saves nothing');
await tickD('bench');
s = await state();
assert.equal(s.sessions.length, 1);
assert.deepEqual([s.sessions[0].done, s.sessions[0].gymId, s.sessions[0].entries.length, s.sessions[0].entries[0].sets.length], [true, 'g1', 1, 1]);
assert.equal(s.sessions[0].entries[0].sets[0].warm, true);
await click('[data-act="cadd"][data-ex="bench"]');                  // copies the previous set
assert.equal(await page.$eval(draft('bench', 0, 'w'), (e) => e.value), '20');
await setVal(draft('bench', 0, 'w'), '60,5'); await setVal(draft('bench', 0, 'r'), 8); await tickD('bench');
await click('[data-act="cadd"][data-ex="bench"]'); await tickD('bench');
await click('[data-act="cadd"][data-ex="bench"]'); await tickD('bench');
s = await state();
const day = s.sessions[0];
assert.equal(day.entries[0].sets.length, 4);
assert.equal(day.entries[0].sets[1].w, '60.5', 'comma decimal normalised');
assert.equal(day.entries[0].sets[3].r, '8', 'add-set copies previous reps');
await shot('21-logger');
// invalid / empty tick is refused and saves nothing
await pickEx('Pull-up', 'pullup'); await tickD('pullup');
assert.match(await toast(), /Reps/);
assert.equal((await state()).sessions[0].entries.length, 1);
await setVal(draft('pullup', 0, 'r'), 1e9); await setVal(draft('pullup', 0, 'w'), 5); await tickD('pullup');
assert.match(await toast(), /Reps: 1 to 100/);
await click('[data-act="cremove"][data-ex="pullup"]');
assert.equal(await page.$('[data-card="pullup"]'), null, 'unsaved card removed without a prompt');
// second exercise lands in the SAME day
await pickEx('Shoulder Press (Dumbbell)', 'dbohp');
await setVal(draft('dbohp', 0, 'w'), 40); await setVal(draft('dbohp', 0, 'r'), 10); await tickD('dbohp');
await click('[data-act="cadd"][data-ex="dbohp"]'); await tickD('dbohp');
s = await state();
assert.equal(s.sessions.length, 1, 'same day and gym -> one session');
assert.equal(s.sessions[0].entries.length, 2);
await shot('22-train-today');
// untick returns the set to a draft; ticking again restores it
await click('[data-act="ctick"][data-ex="dbohp"][data-k="s"][data-i="1"]');
s = await state();
assert.equal(s.sessions[0].entries[1].sets.length, 1);
assert.equal(await page.$eval(draft('dbohp', 0, 'r'), (e) => e.value), '10');
await tickD('dbohp');
assert.equal((await state()).sessions[0].entries[1].sets.length, 2);

// prefill from last time + e1RM best notice (barbell row last week: 50 x 8 x 3)
await page.evaluate(() => {
  const st = window.__liftbook.state;
  st.sessions.push({ id: 'prev1', date: '2026-11-20', name: 'Pull', gymId: 'g1', startedAt: 1, done: true, entries: [{ exId: 'row', sets: [50, 50, 50].map((w) => ({ w: String(w), r: '8', warm: false })) }] });
});
await pickEx('Barbell Row', 'row');
assert.equal(await page.$$eval('[data-card="row"] [data-cf="w"]', (r) => r.map((x) => x.value).join(',')), '50,50,50', 'prefilled from last time');
assert.match(await text('[data-card="row"]'), /Last 50×8/);
await setVal(draft('row', 0, 'w'), 60); await tickD('row');
assert.match(await toast(), /New e1RM best/);
await tickD('row'); await tickD('row');
s = await state();
assert.equal(s.sessions.length, 2);
assert.equal(s.sessions.find((x) => x.date !== '2026-11-20').entries.length, 3);
assert.equal(s.sessions.find((x) => x.date !== '2026-11-20').entries[2].sets.length, 3);

// edit a logged set in place (change event validates), reject a bad edit
await setVal('[data-cf="r"][data-ex="bench"][data-k="s"][data-i="3"]', 7);
s = await state();
const today = s.sessions.find((x) => x.date !== '2026-11-20');
assert.equal(today.entries[0].sets[3].r, '7');
await setVal('[data-cf="r"][data-ex="bench"][data-k="s"][data-i="3"]', 'abc');
assert.match(await toast(), /Reps/);
assert.equal((await state()).sessions.find((x) => x.date !== '2026-11-20').entries[0].sets[3].r, '7', 'bad edit rejected');
// History still edits an entry through the sheet
await sub('train', 'history'); await click('[data-act="hist"]');
await click('[data-act="entryedit"]');
await setVal('[data-df="r"][data-si="3"]', 6); await click('[data-act="dsave"]');
assert.equal((await state()).sessions.find((x) => x.date !== '2026-11-20').entries[0].sets[3].r, '6');
await sub('train', 'log');
await tab('progress'); await sub('progress', 'volume');
let vol = await page.$$eval('.mrow', (rows) => Object.fromEntries(rows.map((r) => [r.querySelector('.nm').textContent, r.querySelector('.val b').textContent])));
assert.equal(vol.Chest, '3'); assert.equal(vol.Shoulders, '2'); assert.equal(vol.Back, '3');
await tab('train');
await click('[data-act="cremove"][data-ex="row"]');                 // confirm dialog is auto-accepted
s = await state();
assert.equal(s.sessions.find((x) => x.date !== '2026-11-20').entries.length, 2);

// strength trends: free weights carry across gyms, machines stay per gym
await page.evaluate((cid) => {
  const st = window.__liftbook.state;
  const mk = (id, date, exId, gymId, w) => ({ id, date, name: 'X', gymId, startedAt: 1, done: true, entries: [{ exId, sets: [{ w: String(w), r: '10', warm: false }] }] });
  st.sessions.push(mk('lp1', '2026-11-10', 'legpress', cid, 100), mk('lp2', '2026-11-12', 'legpress', cid, 110), mk('dm1', '2026-11-11', 'dbbench', cid, 20), mk('dm2', '2026-11-13', 'dbbench', cid, 22));
}, college.id);
await tab('progress'); await sub('progress', 'strength');
let opts = await page.$$eval('[data-act="strex"] option', (o) => o.map((x) => x.textContent));
assert.ok(opts.includes('Dumbbell Bench Press'), 'free weights from another gym are included');
assert.ok(!opts.includes('Leg Press'), 'leg press from another gym is hidden at this gym');
await tab('train'); await setVal('[data-act="gymsel"]', college.id);
await tab('progress'); await sub('progress', 'strength');
opts = await page.$$eval('[data-act="strex"] option', (o) => o.map((x) => x.textContent));
assert.ok(opts.includes('Leg Press'), 'leg press shows when you are at that gym');
await tab('train'); await setVal('[data-act="gymsel"]', 'g1');

// ================= DATABASE =================
await flush();
const idb = await page.evaluate(() => new Promise((res) => {
  const r = indexedDB.open('liftbook'); r.onsuccess = () => {
    const db = r.result, out = {}, names = [...db.objectStoreNames]; let n = 0;
    names.forEach((nm) => { const q = db.transaction(nm).objectStore(nm).count(); q.onsuccess = () => { out[nm] = q.result; if (++n === names.length) res(out); }; });
  };
}));
assert.equal(idb.sessions, 6);
assert.ok(idb.exercises >= 50);
assert.equal(idb.templates, 3);
await page.reload({ waitUntil: 'networkidle0' });
s = await state();
assert.equal(s.sessions.length, 6, 'sessions survive reload from IndexedDB');
assert.equal(s.gyms.length, 2);
assert.equal(s.gymId, 'g1');

// ================= MIGRATION from v1 localStorage =================
await page.evaluate(async () => {
  await new Promise((r) => { const q = indexedDB.deleteDatabase('liftbook'); q.onsuccess = q.onerror = q.onblocked = r; });
  localStorage.setItem('liftbook.v1', JSON.stringify({ v: 1, settings: { unit: 'lb', indirect: true, lo: 8, hi: 16 }, exercises: [{ id: 'bench', name: 'Bench Press (Barbell)', primary: 'Chest', secondary: [] }],
    templates: [], schedule: [null, null, null, null, null, null, null], activeId: null,
    sessions: [{ id: 'old1', date: '2026-11-02', name: 'Old', startedAt: 1, done: true, entries: [{ exId: 'bench', sets: [{ w: '50', r: '5', warm: false }] }] },
      { id: 'open1', date: '2026-11-03', name: 'Unfinished', startedAt: 2, done: false, entries: [{ exId: 'bench', sets: [{ w: '55', r: '5', warm: false }, { w: '', r: '', warm: false }] }] }] }));
});
await page.reload({ waitUntil: 'networkidle0' });
s = await state();
assert.equal(s.sessions.length, 2);
assert.ok(s.sessions.every((x) => x.done), 'unfinished v1/v2 workout is closed into history');
assert.equal(s.sessions.find((x) => x.id === 'open1').entries[0].sets.length, 1, 'empty set dropped');
assert.deepEqual(s.exercises.find((e) => e.id === 'bench').needs, ['barbell', 'bench'], 'legacy exercise gets its equipment needs');
assert.ok(s.exercises.length >= 50, 'new seed exercises added');
assert.equal(s.gyms.length, 1);
assert.equal(s.sessions.find((x) => x.id === 'old1').id, 'old1');
assert.equal(s.settings.unit, 'lb');
assert.equal(s.settings.hi, 16);
assert.ok(s.meals && s.weights && s.foods && s.profile, 'new collections filled in');
await flush();
await page.evaluate(() => localStorage.clear()); // prove the data now comes from IndexedDB
await page.reload({ waitUntil: 'networkidle0' });
assert.equal((await state()).sessions.length, 2, 'migrated data lives in IndexedDB');
await fresh();

// ================= FOOD: no key yet =================
await tab('food');
await click('[data-act="addfood"]');
await click('[data-act="foodphoto"]');
assert.match(await toast(), /OpenRouter key/);
assert.equal(await text('h1'), 'More');

// ================= AI settings =================
await click('[data-act="loadmodels"]');
await page.waitForFunction(() => document.querySelector('#vm option'));
assert.equal(await page.$$eval('#vm option', (o) => o.length), 1, 'vision list only has vision models');
assert.equal(await page.$$eval('#tm option', (o) => o.length), 2);
await setVal('[data-act="aikey"]', 'sk-or-test-123');
await setVal('[data-act="aivm"]', 'vendor/vision-free:free');
await click('[data-act="testai"]');
await waitToast(/Connected/);

// ================= FOOD: photo =================
await tab('food');
await click('[data-act="addfood"]');
await (await page.$('#photo')).uploadFile(photo);
await page.waitForSelector('.rv');
assert.equal(await page.$$eval('.rv', (r) => r.length), 2, 'junk item dropped');
assert.match(await text('.sheet'), /1 unreadable item/);
assert.match(await text('.sheet'), /do not match the macros/);
assert.equal(await page.evaluate(() => window.__pwned), undefined, 'hostile name rendered as text');
await shot('10-review');
await setVal('[data-rv="0:grams"]', 90); // 180 -> 90 halves the macros
assert.equal(await page.$eval('[data-rv="0:kcal"]', (e) => e.value), '117');
assert.equal(await page.$eval('[data-rv="0:c"]', (e) => e.value), '25.5');
await click('[data-act="rvdel"][data-i="1"]');
assert.equal(await page.$$eval('.rv', (r) => r.length), 1);
await setVal('#rvmeal', 'Lunch');
await click('[data-act="rvadd"]');
s = await state();
assert.equal(s.meals.length, 1);
assert.deepEqual([s.meals[0].name, s.meals[0].grams, s.meals[0].kcal, s.meals[0].meal, s.meals[0].src, s.meals[0].est], ['Steamed rice', 90, 117, 'Lunch', 'photo', true]);
assert.equal(s.foods.length, 1, 'saved to My foods');
assert.equal(s.foods[0].per100.kcal, 130);

// ================= FOOD: describe =================
await click('[data-act="addfood"]'); await click('[data-act="fooddesc"]');
await setVal('#desc', '2 rotis'); await click('[data-act="descgo"]');
await page.waitForSelector('.rv'); await click('[data-act="rvadd"]');
assert.equal((await state()).meals.length, 2);

// ================= FOOD: barcode =================
await click('[data-act="addfood"]'); await click('[data-act="foodcode"]');
await setVal('#bcn', '8901234567890'); await click('[data-act="bclook"]');
await page.waitForSelector('#bcg');
await setVal('#bcg', 50); await click('[data-act="bcadd"]');
s = await state();
const oats = s.meals.find((m) => m.src === 'barcode');
assert.deepEqual([oats.name, oats.grams, oats.kcal, oats.p], ['Acme Rolled Oats', 50, 185, 6.5]);
await click('[data-act="addfood"]'); await click('[data-act="foodcode"]');
await setVal('#bcn', '123'); await click('[data-act="bclook"]');
await waitToast(/8 to 14 digits/);
await setVal('#bcn', '00000000'); await click('[data-act="bclook"]');
await waitToast(/Not found/);
await click('[data-act="closeov"]');

// ================= FOOD: manual, saved foods, edit =================
await click('[data-act="addfood"]'); await click('[data-act="foodman"]');
await click('[data-act="mangosave"]');
assert.match(await toast(), /needed/);
await setVal('#mn', 'Whey scoop'); await setVal('#mg', 30); await setVal('#mk', 120); await setVal('#mp', 24); await setVal('#mc', 3);
await click('[data-act="mangosave"]');
assert.equal((await state()).meals.at(-1).f, 0);
await click('[data-act="addfood"]');
await setVal('#fq', 'rice');
assert.equal(await page.$$eval('#flist .item', (i) => i.length), 1);
await click('#flist .item');
await setVal('#ug', 200); await click('[data-act="usefoodadd"]');
s = await state();
assert.equal(s.meals.at(-1).kcal, 260);
assert.equal(s.meals.at(-1).src, 'saved');
await click(`[data-act="editmeal"][data-id="${s.meals.at(-1).id}"]`); // 200 g -> 100 g halves
await setVal('#eg', 100); await click('[data-act="mealsave"]');
s = await state();
assert.equal(s.meals.at(-1).kcal, 130);
const total = s.meals.reduce((a, m) => a + m.kcal, 0);
assert.match(await text('#view'), new RegExp(`${total}`));
await shot('11-food');

// ================= AI failure modes =================
forceStatus = 429;
await click('[data-act="addfood"]'); await click('[data-act="fooddesc"]');
await setVal('#desc', 'something'); await click('[data-act="descgo"]');
await waitToast(/rate limited/);
forceStatus = null;

// ================= DIET =================
await tab('food'); await sub('food', 'targets');
assert.equal(await page.$eval('[data-act="genplan"]', (b) => b.disabled), true, 'plan needs a profile first');
await setVal('[data-prof="age"]', 25); await setVal('[data-prof="cm"]', 175); await setVal('[data-prof="kg"]', 70); await setVal('[data-prof="activity"]', 'moderate');
assert.deepEqual((await page.$$eval('.targets b', (b) => b.map((x) => x.textContent))).slice(0, 2), ['2590', '126']);
await setVal('[data-prof="proteinPerKg"]', 9);
assert.match(await toast(), /0.8 to 3/);
await click('[data-act="genplan"]');
await page.waitForSelector('[data-act="logplanmeal"]');
assert.equal(await page.$$eval('[data-act="logplanmeal"]', (b) => b.length), 2);
assert.match(await text('#view'), /850 kcal/); // 260 + 330 + 260
await shot('12-diet');
const before = (await state()).meals.length;
await click('[data-act="logplanmeal"][data-mi="1"]');
s = await state();
assert.equal(s.meals.length, before + 2);
assert.equal(s.meals.at(-1).meal, 'Lunch');
assert.equal(s.meals.at(-1).est, true);

// ================= BODY + STRENGTH =================
await page.evaluate(() => {
  const st = window.__liftbook.state;
  [0, 7, 14, 21].forEach((d, i) => { const date = new Date(Date.UTC(2026, 10, 1 + d)).toISOString().slice(0, 10); st.weights.push({ id: date, date, kg: 80 - i * 0.5 }); });
  const mkS = (id, date, w) => ({ id, date, name: 'Bench day', startedAt: 1, done: true, entries: [{ exId: 'bench', sets: [{ w, r: 5, warm: false }] }] });
  st.sessions.push(mkS('p1', '2026-11-03', 60), mkS('p2', '2026-11-10', 62.5), mkS('p3', '2026-11-17', 65));
});
await tab('progress'); await sub('progress', 'weight');
assert.match(await text('#view'), /-0\.5 kg\/week/);
assert.ok(await page.$('#view svg polyline'), 'weight chart drawn');
await setVal('#bw', '72,4'); await click('[data-act="logweight"]');
s = await state();
assert.equal(s.weights.at(-1).kg === 72.4 || s.weights.some((w) => w.kg === 72.4), true);
assert.equal(s.profile.kg, 72.4);
await shot('13-body');
await sub('progress', 'strength');
assert.ok(await page.$('#view svg polyline'), 'strength chart drawn');
assert.match(await text('#view'), /best: 75\.8/); // 65 x 5 -> 75.8 (state was reset before this section)
await shot('14-strength');

// ================= BACKUP / RESTORE =================
const backup = await page.evaluate(() => JSON.stringify(window.__liftbook.exportable()));
const parsed = JSON.parse(backup);
assert.equal(parsed.ai.key, '', 'API key is not written to backups');
assert.ok(parsed.meals.length > 0 && parsed.weights.length > 0);
fs.writeFileSync('/tmp/lbt/backup.json', backup);
const mealsBefore = (await state()).meals.length;
await fresh();
await tab('more');
await (await page.$('#file')).uploadFile('/tmp/lbt/backup.json');
await page.waitForFunction(() => window.__liftbook.state.meals.length > 0);
s = await state();
assert.equal(s.meals.length, mealsBefore);
assert.equal(s.ai.key, '', 'fresh device has no key after restore');
fs.writeFileSync('/tmp/lbt/bad.json', '{"v":1,"exercises":[],"templates":[],"sessions":[],"meals":"oops"}');
await (await page.$('#file')).uploadFile('/tmp/lbt/bad.json');
await waitToast(/meals must be a list/);

// ================= BODY MAP =================
await fresh();
await page.evaluate(() => {
  const st = window.__liftbook.state, now = new Date();
  const d = (n) => { const x = new Date(now); x.setDate(x.getDate() - n); const p = (v) => String(v).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`; };
  const mkS = (id, ago, entries) => ({ id, date: d(ago), name: 'T', gymId: 'g1', startedAt: ago, done: true, entries: entries.map(([exId, n]) => ({ exId, sets: Array.from({ length: n }, () => ({ w: '60', r: '8', warm: false })) })) });
  st.sessions.push(mkS('h1', 0, [['bench', 12], ['row', 3]]), mkS('h2', 10, [['bench', 6]]));
});
await tab('progress'); await sub('progress', 'map');
const lvOf = (m) => page.$eval(`g[data-m="${m}"]`, (g) => g.getAttribute('class').match(/lv(\d)/)[1]);
const chip = (m) => page.$eval(`.mchip[data-m="${m}"] b`, (b) => b.textContent);
assert.equal(await page.$$eval('#body g[data-m]', (g) => g.length), 7, 'front view has 7 touchable muscles');
assert.equal(await chip('Chest'), '12'); assert.equal(await chip('Back'), '3');
assert.equal(await lvOf('Chest'), '3', 'week: 12 sets is inside 10-20'); assert.equal(await lvOf('Abs'), '0');
await click('[data-act="mapscope"][data-v="session"]');
assert.equal(await chip('Chest'), '12');
assert.equal(await lvOf('Chest'), '4', 'session: 12 sets is above half-range 5-10');
const since = await page.evaluate(() => 11); // first workout 10 days ago -> window of 11 days
const expect = (Math.round(((18 / (since / 7)) * 10)) / 10).toString(); // 18 chest sets over 11/7 weeks
await click('[data-act="mapscope"][data-v="month"]');
assert.equal(await chip('Chest'), expect, 'month: average per week, window clipped to first workout');
await click('[data-act="mapscope"][data-v="all"]');
assert.equal(await chip('Chest'), expect);
await click('[data-act="mapscope"][data-v="week"]');
assert.match(await text('.mute.small'), /This week|week/);

// tap a muscle: zoom, caption, details
const fullW = async () => +(await page.$eval('#body', (e) => e.getAttribute('viewBox'))).split(' ')[2];
const fw = await fullW();
await click('g[data-m="Chest"]');
await sleep(700);
assert.ok((await fullW()) < fw * 0.8, 'zoomed in on the muscle');
assert.match(await text('.holo .cap'), /Chest 12 sets\/wk · In range/);
assert.equal(await text('.mcard h3'), 'Chest');
assert.match(await text('.mcard'), /Last trained today/);
assert.match(await text('.mcard'), /Most sets here:.*Bench Press \(Barbell\) \(12\)/);
assert.match(await text('.mcard'), /Not enough data to judge strength/);
await shot('30-map-zoom');
await click('[data-act="mapreset"]');
await sleep(700);
assert.equal(await fullW(), fw, 'back to the whole body');
assert.equal(await page.$('.mcard'), null);
// a muscle only visible from behind flips the view
await click('.mchip[data-m="Hamstrings"]');
assert.equal(await page.$eval('[data-act="mapview"]', (b) => b.dataset.v), 'front', 'now showing the back, so the button offers the front');
assert.equal(await text('.mcard h3'), 'Hamstrings');
assert.match(await text('.mcard'), /Never trained yet/);
await click('[data-act="mapview"][data-v="front"]'); // Hamstrings is not on the front, selection clears
assert.equal(await page.$('.mcard'), null);
// keyboard access
await page.evaluate(() => document.querySelector('g[data-m="Quads"]').focus());
assert.equal(await page.evaluate(() => document.activeElement.dataset.m), 'Quads', 'muscle regions are keyboard-focusable');
await page.keyboard.press('Enter');
assert.equal(await text('.mcard h3'), 'Quads');
await click('[data-act="mapreset"]');
// strength trend and balance notes appear once there is enough data
await page.evaluate(() => {
  const st = window.__liftbook.state, now = new Date();
  const d = (n) => { const x = new Date(now); x.setDate(x.getDate() - n); const p = (v) => String(v).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`; };
  [[25, 50], [18, 55], [12, 58]].forEach(([ago, w], i) => st.sessions.push({ id: 'tr' + i, date: d(ago), name: 'T', gymId: 'g1', startedAt: 1, done: true, entries: [{ exId: 'bench', sets: [{ w: String(w), r: '5', warm: false }] }] }));
});
await tab('train'); await tab('progress');
await click('g[data-m="Chest"]'); await sleep(500);
assert.match(await text('.mcard'), /trending up/);
assert.match(await text('.mcard'), /Chest is getting about .*× the sets of Back/);
await shot('31-map-card');
await tab('train'); await tab('progress'); // leaving and returning keeps the selection but must not crash
assert.ok(await page.$('#body'));

// ================= LAYOUT: no sideways overflow anywhere =================
for (const [t, subs] of [['train', ['log', 'history']], ['food', ['today', 'targets']], ['progress', ['totals', 'map', 'volume', 'strength', 'weight']], ['more', [null]]]) {
  await tab(t);
  for (const sb of subs) {
    if (sb) await sub(t, sb);
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(w <= 390, `${t}/${sb} overflows horizontally: ${w}`);
  }
}
await tab('more'); await shot('15-more');
assert.equal(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())), true);
assert.deepEqual(errors, []);
await browser.close();
console.log('e2e ok');
