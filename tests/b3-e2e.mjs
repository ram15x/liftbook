// 3D body end-to-end in headless Chrome with software WebGL (SwiftShader).
// Proves behaviour (picking, rotation, fallback), not that it looks good on a real GPU or phone.
import puppeteer from 'puppeteer-core';

const url = process.argv[2] || 'http://localhost:8765/index.html';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [], results = [];
const check = (n, ok, d = '') => { results.push(ok); console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (ok ? '' : '  -> ' + d)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LEVEL_3D = ['#4a6a8e', '#3b82d6', '#2dd4bf', '#ffb02e', '#ff5d73'];

async function open(w = 1280, h = 900, blockThree = false) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|three\.min/.test(m.text()) && errors.push('console: ' + m.text()));
  page.on('dialog', (d) => d.accept());
  await page.setViewport({ width: w, height: h });
  if (blockThree) { const c = await page.createCDPSession(); await c.send('Network.enable'); await c.send('Network.setBypassServiceWorker', { bypass: true }); await page.setRequestInterception(true); page.on('request', (r) => (r.url().includes('three.min.js') ? r.abort() : r.continue())); }
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.evaluate(async () => { localStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('liftbook'); q.onsuccess = q.onerror = q.onblocked = r; }); });
  await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__liftbook);
  await page.evaluate(async () => {
    const S = window.__liftbook.state, p = (n) => String(n).padStart(2, '0');
    for (let i = 1; i < 14; i += 2) { const d = new Date(Date.now() - i * 86400000); S.sessions.push({ id: 's' + i, date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, gymId: S.gymId, name: 'W', done: true, entries: ['bench', 'row', 'squat', 'curl'].map((id, k) => ({ id: 'e' + i + k, exId: id, sets: [1, 2, 3, 4, 5, 6].map(() => ({ w: 60, r: 8, warm: false })) })) }); }
    window.__liftbook.save(); await window.__liftbook.flush();
  });
  await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__liftbook);
  return page;
}
const toMap = async (page) => { await page.$eval('[data-tab="progress"]', (e) => e.click()); await page.$eval('[data-act="sub"][data-v="map"]', (e) => e.click()); };
const b3 = (page, fn, ...a) => page.evaluate((src, ...args) => new Function('b3', 'args', `return (${src})(b3, ...args)`)(window.__liftbook.b3(), args), fn.toString(), ...a);

// ---------- 1. default 3D ----------
let page = await open();
await toMap(page); await page.waitForSelector('.b3canvas', { timeout: 15000 }); await page.waitForFunction(() => window.__liftbook.b3());
check('3D is the default and mounts one canvas', (await page.$$('.b3canvas')).length === 1);
check('11 muscle groups in the scene', (await b3(page, (b) => b.debug.muscles().length)) === 11);
check('view buttons shown (front/back/left/right/spin/2D)', (await page.$$eval('.b3bar .btn', (b) => b.map((x) => x.textContent))).join() === 'Front,Back,Left,Right,Spin,2D');
const cov = await b3(page, (b) => b.debug.coverage());
check('canvas actually draws the body (not blank)', cov > 0.03 && cov < 0.95, String(cov));
check('old 2D svg is not rendered alongside', !(await page.$('#body')));

// ---------- 2. colours follow the same levels as the list ----------
const lv = await page.$$eval('.mchip', (cs) => Object.fromEntries(cs.map((c) => [c.dataset.m, +/lv(\d)i/.exec(c.querySelector('i').className)[1]])));
const cols = await b3(page, (b) => Object.fromEntries(b.debug.muscles().map((m) => [m, b.debug.colour(m)])));
check('each muscle colour matches its level in the list', Object.keys(lv).every((m) => cols[m] === LEVEL_3D[lv[m]]), JSON.stringify({ lv, cols }));
check('trained and untrained muscles differ in colour', new Set(Object.values(cols)).size >= 2);

// ---------- 3. every muscle can be picked by a real mouse click ----------
const keepCanvas = await page.evaluate(() => { window.__c0 = document.querySelector('.b3canvas'); return true; });
const miss = [];
for (const m of ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Quads', 'Hamstrings', 'Glutes', 'Calves', 'Abs', 'Forearms']) {
  let done = false;
  for (const az of [0, Math.PI, Math.PI / 2, -Math.PI / 2, 0.6, Math.PI - 0.6]) {
    await b3(page, (b, a) => b.debug.setCamera(a), az);
    const pos = await b3(page, (b, mm, a) => b.debug.screenPos(mm, a), m, az);
    const good = pos.find((p) => p.hit === m);
    if (!good) continue;
    await b3(page, (b, a) => b.debug.setCamera(a), az);
    await page.mouse.click(good.x, good.y); await sleep(150);
    const sel = await page.$eval('.mchip[aria-pressed="true"]', (e) => e.dataset.m).catch(() => null);
    if (sel === m) { done = true; break; }
  }
  if (!done) miss.push(m);
  await page.evaluate(() => document.querySelector('[data-act="mapreset"]')?.click()); await sleep(80);
}
check('all 11 muscles are selectable by clicking the 3D body', miss.length === 0, miss.join());
check('selecting never rebuilt the canvas (same element, one context)', await page.evaluate(() => document.querySelector('.b3canvas') === window.__c0 && document.querySelectorAll('.b3canvas').length === 1));
await page.mouse.click(5, 5);

// clicking empty space inside the canvas clears the selection
await page.$eval('.mchip[data-m="Chest"]', (e) => e.click()); await sleep(120);
const rc = await page.$eval('.b3canvas', (c) => { const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
await page.mouse.click(rc.x + 8, rc.y + 8); await sleep(150);
check('tapping empty space deselects', !(await page.$('.mchip[aria-pressed="true"]')));

// ---------- 4. selecting zooms the camera onto the muscle ----------
await page.$eval('.mchip[data-m="Calves"]', (e) => e.click()); await sleep(1500);
const zs = await b3(page, (b) => b.debug.state());
check('selecting Calves turns to the back and zooms in on the lower legs', Math.abs(Math.cos(zs.az) + 1) < 0.2 && zs.r < 2.6 && zs.ty < 0.6, JSON.stringify(zs));
await page.$eval('[data-act="mapreset"]', (e) => e.click()); await sleep(1500);
const zr = await b3(page, (b) => b.debug.state());
check('"Back to body" returns to the full-body view', zr.r > 3.2 && Math.abs(zr.ty - 0.9) < 0.1, JSON.stringify(zr));

// ---------- 5. view buttons, drag, wheel, keyboard ----------
await page.$eval('[data-act="m3view"][data-v="back"]', (e) => e.click()); await sleep(1200);
const bv = await b3(page, (b) => b.debug.state());
check('Back button swings the camera to the rear', Math.abs(Math.cos(bv.az) + 1) < 0.05, JSON.stringify(bv));
const a0 = (await b3(page, (b) => b.debug.state())).az;
await page.mouse.move(rc.x + rc.w / 2, rc.y + rc.h / 2); await page.mouse.down(); await page.mouse.move(rc.x + rc.w / 2 + 120, rc.y + rc.h / 2, { steps: 6 }); await page.mouse.up();
const a1 = (await b3(page, (b) => b.debug.state())).az;
check('dragging sideways rotates the body', Math.abs(a1 - a0) > 0.5, `${a0} -> ${a1}`);
check('a drag does not select a muscle', !(await page.$('.mchip[aria-pressed="true"]')));
const r0 = (await b3(page, (b) => b.debug.state())).r;
await page.mouse.move(rc.x + rc.w / 2, rc.y + rc.h / 2); await page.mouse.wheel({ deltaY: -400 });
const r1 = (await b3(page, (b) => b.debug.state())).r;
await page.mouse.wheel({ deltaY: 100000 }); await page.mouse.wheel({ deltaY: 100000 });
for (let i = 0; i < 40; i++) await page.mouse.wheel({ deltaY: 300 });
const r2 = (await b3(page, (b) => b.debug.state())).r;
check('wheel zooms in and is clamped when zooming out', r1 < r0 && r2 <= 4.6 + 1e-6 && r2 > r1, `${r0} ${r1} ${r2}`);
await page.focus('.b3wrap'); const t0 = (await b3(page, (b) => b.debug.state())).tAz;
await page.keyboard.press('ArrowLeft'); const t1 = (await b3(page, (b) => b.debug.state())).tAz;
await page.keyboard.press('+'); const rr = (await b3(page, (b) => b.debug.state())).tR;
check('keyboard: arrows rotate, plus zooms', t1 > t0 && rr < 4.6, `${t0} ${t1} ${rr}`);
await page.keyboard.press('0'); await sleep(900);
check('keyboard: 0 resets the view', (await b3(page, (b) => b.debug.state())).tR > 3.4);
const sp = await page.$eval('[data-act="m3spin"]', (e) => { e.click(); return e.getAttribute('aria-pressed'); });
check('Spin toggle works', sp === 'false' && (await b3(page, (b) => b.isSpinning())) === false);

// ---------- 6. leaving the tab stops rendering, coming back works ----------
await page.$eval('[data-tab="train"]', (e) => e.click()); await sleep(200);
check('leaving the Map detaches the canvas (render loop stops)', await b3(page, (b) => !b.wrap.isConnected));
await toMap(page); await sleep(800);
check('returning re-attaches the same canvas and draws', (await b3(page, (b) => b.wrap.isConnected)) && (await b3(page, (b) => b.debug.coverage())) > 0.03 && (await page.$$('.b3canvas')).length === 1);

// ---------- 7. 2D fallback toggle persists ----------
await page.$eval('[data-act="m3mode"]', (e) => e.click()); await sleep(300);
check('2D button shows the SVG body and removes the canvas', !!(await page.$('#body')) && !(await page.$('.b3canvas')));
check('2D body still selects muscles', await (async () => { await page.$eval('#body g[data-m="Chest"]', (e) => e.dispatchEvent(new MouseEvent('click', { bubbles: true }))); await sleep(100); return !!(await page.$('.mcard')); })());
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__liftbook); await toMap(page); await sleep(400);
check('choice is remembered after reload', !!(await page.$('#body')) && !(await page.$('.b3canvas')));
await page.$eval('[data-act="m3mode"]', (e) => e.click()); await page.waitForSelector('.b3canvas', { timeout: 15000 });
check('3D button brings it back', true);
await page.close();

// ---------- 8. load failure falls back to 2D ----------
page = await open(1280, 900, true);
await toMap(page); await sleep(1500);
check('if three.js fails to load, the 2D body is shown with a message', !!(await page.$('#body')) && /3D view is not available/.test(await page.$eval('#toast', (e) => e.textContent)));
await page.close();

// ---------- 9. phone layout ----------
page = await open(390, 844);
await toMap(page); await page.waitForSelector('.b3canvas', { timeout: 15000 }); await sleep(600);
check('phone: no horizontal overflow with the 3D view', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '');
check('phone: canvas fits inside the screen', await page.$eval('.b3canvas', (c) => { const r = c.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5 && r.height > 300; }));
check('phone: canvas leaves vertical swipes to the page (touch-action: pan-y)', await page.$eval('.b3canvas', (c) => getComputedStyle(c).touchAction === 'pan-y'));
await page.close();

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
