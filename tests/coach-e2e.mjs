// Coach + AI lookup end-to-end. Groq and OpenRouter are MOCKED: this proves our handling and what we send,
// not that the real services answer in this shape. (CORS to Groq was checked separately from a real browser.)
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:8765/index.html';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push('console: ' + m.text()));
page.on('dialog', (d) => d.accept());

const seen = []; let mode = 'ok', injected = false;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
await page.setRequestInterception(true);
page.on('request', (req) => {
  const u = req.url();
  if (!/groq\.com|openrouter\.ai/.test(u)) return req.continue();
  if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS });
  const json = (o, status = 200) => req.respond({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(o) });
  const auth = req.headers().authorization || '';
  if (u.endsWith('/models')) {
    seen.push({ u, auth });
    if (u.includes('groq')) return auth === 'Bearer gsk_test' ? json({ data: [{ id: 'whisper-large-v3', active: true }, { id: 'llama-3.3-70b-versatile', active: true }, { id: 'openai/gpt-oss-120b', active: true }, { id: 'meta-llama/llama-4-scout-17b-16e-instruct', active: true }, { id: 'llama-guard-4-12b', active: true }] }) : json({ error: { message: 'Invalid API Key' } }, 401);
    return json({ data: [] });
  }
  const body = JSON.parse(req.postData() || '{}'), prompt = JSON.stringify(body.messages);
  seen.push({ u, auth, prompt, model: body.model, max: body.max_tokens, effort: body.reasoning_effort });
  const reply = (content) => json({ choices: [{ message: { content } }] });
  if (mode === 'rate') return json({ error: { message: 'Rate limit reached' } }, 429);
  if (prompt.includes('single word')) return reply('ok');
  if (prompt.includes("Pick today's session")) return reply('```json\n' + JSON.stringify({ verdict: 'Chest <b>was hit yesterday</b>. Train back today.', picks: [{ id: 'row', sets: 4, reps: '8-10', why: 'Back is behind' }, { id: 'NOT_A_REAL_ID', sets: 3, reps: '10', why: 'bogus' }, { id: 'latpd', sets: 99, reps: '<img src=x onerror=window.__pwn=1>', why: 'x' }], warnings: ['Skip chest <script>window.__pwn=1</script>'] }) + '\n```');
  if (prompt.includes('A gym member searched')) {
    if (prompt.includes('Zzzz')) return reply('{"unknown":true}');
    if (prompt.includes('Wingmaker')) return reply('{"unknown":false,"name":"Wingmaker","primary":"Wings","secondary":[],"equipment":"","note":"x"}');
    return reply('{"unknown":false,"name":"Hammer Iso-Lateral Row","primary":"back","secondary":["Biceps","Back","Nonsense"],"equipment":"seatedrow","note":"Chest-supported, one arm at a time."}');
  }
  if (prompt.includes('The user ate')) return reply('{"items":[{"name":"Paneer tikka","grams":150,"kcal":330,"protein_g":22,"carbs_g":6,"fat_g":24}]}');
  if (prompt.includes('TASK: Review')) return reply('Chest got 4 sets and back 0 <img src=x onerror=window.__pwn=1>.\n\nFix that.');
  return reply('Pick the row. It is easier to load.');
});

const click = (sel) => page.$eval(sel, (el) => el.click());
const tab = (t) => click(`[data-tab="${t}"]`);
const setVal = (sel, v) => page.$eval(sel, (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, String(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__liftbook.state)));
const toastT = () => page.$eval('#toast', (e) => e.textContent);
const waitToast = (re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#toast').textContent), { timeout: 5000 }, re.source);
const waitSel = (s) => page.waitForSelector(s, { timeout: 5000 });
const results = []; const check = (n, ok, d = '') => { results.push(ok); console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (ok ? '' : '  -> ' + d)); };

await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(async () => { localStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('liftbook'); q.onsuccess = q.onerror = q.onblocked = r; }); });
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__liftbook);

// seed: chest trained yesterday, back never
await page.evaluate(async () => {
  const S = window.__liftbook.state, d = new Date(Date.now() - 86400000), p = (n) => String(n).padStart(2, '0');
  S.sessions.push({ id: 's1', date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, gymId: S.gymId, name: 'W', done: true, entries: [{ id: 'e1', exId: 'bench', sets: [1, 2, 3, 4].map(() => ({ w: 60, r: 8, warm: false })) }] });
  S.profile = { ...S.profile, age: 22, cm: 175, kg: 72 };
  window.__liftbook.save(); await window.__liftbook.flush();
});
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__liftbook);

// 1. no key
await tab('coach');
check('coach: tab opens with Ram avatar', !!(await page.$('.coachhead svg.avatar')));
check('coach: AI warning visible', !!(await page.$('.aiwarn')));
const head = await page.$eval('.say', (e) => e.textContent);
check('coach: computed headline flags chest recovering', /Chest was hit within the last day/.test(head), head);
const rows = await page.$$eval('.mchk', (r) => r.map((x) => x.textContent));
check('coach: muscle check lists all 11 muscles without a key', rows.length === 11 && /Chest.*yesterday/.test(rows[0]) && /Back.*never/.test(rows[1]), rows.slice(0, 2).join('|'));
await click('[data-act="coachplan"]');
await waitToast(/Add your OpenRouter key/);
check('coach: asking without a key sends you to settings', (await page.$eval('h1', (e) => e.textContent)) === 'More');

// 2. Groq settings
await click('[data-act="aiprov"][data-v="groq"]');
await setVal('[data-act="aikey"]', 'gsk_bad'); await click('[data-act="loadmodels"]'); await waitToast(/rejected the key/);
check('groq: bad key gives a clear message', /rejected the key/.test(await toastT()));
await setVal('[data-act="aikey"]', 'gsk_test'); await click('[data-act="loadmodels"]');
await page.waitForFunction(() => /models loaded/.test(document.body.textContent), { timeout: 5000 });
let st = await state();
check('groq: model list drops whisper and guard models', (await page.$$eval('#tm option', (o) => o.map((x) => x.value))).join() === 'llama-3.3-70b-versatile,meta-llama/llama-4-scout-17b-16e-instruct,openai/gpt-oss-120b', 'x');
check('groq: blanks auto-filled (text=70b, vision=scout)', st.ai.groqText === 'openai/gpt-oss-120b' && /scout/.test(st.ai.groqVision), JSON.stringify(st.ai));
check('groq: key stored separately from OpenRouter key', st.ai.groqKey === 'gsk_test' && st.ai.key === '', JSON.stringify(st.ai));
await click('[data-act="testai"]'); await waitToast(/Connected/);
const t = seen.filter((x) => x.prompt?.includes('single word')).at(-1);
check('groq: test call goes to api.groq.com with the Groq key and model', /api\.groq\.com\/openai\/v1\/chat\/completions/.test(t.u) && t.auth === 'Bearer gsk_test' && t.model === 'openai/gpt-oss-120b', JSON.stringify(t));
check('groq reasoning model: token cap raised and low reasoning effort requested (tiny caps return empty answers)', t.max >= 1500 && t.effort === 'low', JSON.stringify({ max: t.max, effort: t.effort }));
check('backup export blanks both keys', await page.evaluate(() => { const e = window.__liftbook.exportable(); return e.ai.key === '' && e.ai.groqKey === ''; }));

// 3. plan
await tab('coach'); await click('[data-act="coachplan"]');
await waitSel('.plan');
const picks = await page.$$eval('.plan .pick', (p) => p.map((x) => x.textContent));
check('plan: bogus exercise id dropped, valid ones kept', picks.length === 2 && /Barbell Row/.test(picks[0]), JSON.stringify(picks));
check('plan: sets clamped to 8, reps stripped of angle brackets', /8 ×/.test(picks[1]) && !/[<>]/.test(picks[1]), picks[1]);
check('plan: model HTML is not injected', !(await page.evaluate(() => window.__pwn)) && !(await page.$('.plan .say *, .plan .pick img, .plan .warnt *')) && !/[<>]/.test(await page.$eval('.plan .say', (e) => e.textContent)));
const sent = seen.filter((x) => x.prompt?.includes("Pick today's session")).at(-1);
check('plan: facts sent include the recovery flag and exact exercise ids', /recovering/.test(sent.prompt) && /row\|Barbell Row\|Back/.test(sent.prompt), sent.prompt.slice(0, 200));
check('plan: system prompt demands blunt, facts-only', /Do not flatter/.test(sent.prompt) && /ONLY the facts/.test(sent.prompt));
check('plan: no API key or name in the prompt', !/gsk_/.test(sent.prompt));
await click('[data-act="coachaddall"]');
await page.waitForFunction(() => document.querySelector('h1').textContent === 'Train');
check('plan: Add all puts the picks on today\'s Train page', (await page.$$eval('[data-card]', (c) => c.length)) === 2);

// 4. text answers + injection
await tab('coach'); await click('[data-act="coachtask"][data-k="week"]');
await waitSel('.coachans');
check('review: answer shown as text, HTML escaped', !(await page.$('.coachans img')) && /<img/.test(await page.$eval('.coachans .ans', (e) => e.textContent)) && !(await page.evaluate(() => window.__pwn)));
check('review: marked AI', /AI/.test(await page.$eval('.coachans .pill', (e) => e.textContent)));
await setVal('#cq', 'row or lat pulldown?'); await click('[data-act="coachtask"][data-k="ask"]');
await page.waitForFunction(() => document.querySelectorAll('.coachans').length === 2, { timeout: 5000 });
check('ask: free question answered and listed first', /Pick the row/.test(await page.$eval('.coachans .ans', (e) => e.textContent)));
await click('[data-act="coachtask"][data-k="cmp"]'); await waitToast(/two different exercises/);
check('compare: requires two different exercises', true);
mode = 'rate'; await click('[data-act="coachtask"][data-k="week"]'); await waitToast(/Groq 429.*rate limited/);
check('rate limit: error names the provider and says wait', /Groq 429/.test(await toastT()));
check('rate limit: busy state clears so buttons work again', !(await page.$('[data-act="coachplan"][disabled]')));
mode = 'ok';

// 5. picker AI lookup (gym without that machine ticked, so the app should offer to tick it)
await page.evaluate(() => { const g = window.__liftbook.state.gyms.find((x) => x.id === window.__liftbook.state.gymId); g.equip = g.equip.filter((e) => e !== 'seatedrow'); window.__liftbook.save(); });
await tab('train'); await click('[data-act="pick"]'); await page.waitForSelector('#q');
await page.type('#q', 'Hammer Strength Iso Row');
check('picker: no match offers the AI lookup', !!(await page.$('#aislot [data-act="aiex"]')));
await click('[data-act="aiex"]'); await waitSel('#aen');
check('picker: AI result shown for review with warning, muscles validated', /Back/.test(await page.$eval('#aep', (e) => e.value)) && !!(await page.$('.aiwarn')) && /Biceps/.test(await page.$eval('.sheet', (e) => e.textContent)) && !/Nonsense/.test(await page.$eval('.sheet', (e) => e.textContent)));
check('picker: offers to mark missing equipment at this gym', !!(await page.$('#aeg')));
await click('[data-act="aiexadd"]'); await sleep(200);
st = await state(); const ne = st.exercises.find((e) => e.name === 'Hammer Iso-Lateral Row');
check('picker: exercise saved with validated fields', ne && ne.primary === 'Back' && ne.secondary.join() === 'Biceps' && ne.needs.join() === 'seatedrow', JSON.stringify(ne));
check('picker: gym equipment updated when the box was ticked', (await state()).gyms.some((g) => g.equip.includes('seatedrow')));
check('picker: it now appears in the list', /Hammer Iso-Lateral Row/.test(await page.$eval('#plist', (e) => e.textContent)));
await page.$eval('#q', (e) => { e.value = ''; }); await page.type('#q', 'Zzzz machine');
await click('[data-act="aiex"]'); await sleep(100); await page.waitForFunction(() => !document.querySelector('[data-act="cancelai"]') && document.querySelector('#q'), { timeout: 5000 }); await waitToast(/could not place that/);
check('picker: unknown machine is not invented', !(await state()).exercises.some((e) => /Zzzz/.test(e.name)));
check('picker: picker is restored after an unknown result', !!(await page.$('#q')) && (await page.$eval('#q', (e) => e.value)) === 'Zzzz machine');
await page.$eval('#q', (e) => { e.value = ''; }); await page.type('#q', 'Wingmaker');
await click('[data-act="aiex"]'); await sleep(100); await page.waitForFunction(() => !document.querySelector('[data-act="cancelai"]') && document.querySelector('#q'), { timeout: 5000 }); await waitToast(/could not place that/);
check('picker: invalid muscle from the model is rejected', !(await state()).exercises.some((e) => /Wingmaker/.test(e.name)));
await click('[data-act="closeov"]');

// 6. food search AI
await tab('food'); await click('[data-act="addfood"]').catch(() => {});
if (!(await page.$('#fq'))) { const b = await page.$('[data-act="foodadd"], [data-act="addmeal"], [data-act="addfood"]'); b && (await b.evaluate((e) => e.click())); }
await page.waitForSelector('#fq', { timeout: 5000 });
await page.type('#fq', 'paneer tikka');
await click('[data-act="aifood"]'); await page.waitForFunction(() => /Check these before adding/.test(document.body.textContent), { timeout: 5000 });
check('food search: AI estimate goes through the review screen', (await page.$$eval('.sheet input', (i) => i.map((x) => x.value))).includes('Paneer tikka'));

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
