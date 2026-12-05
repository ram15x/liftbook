// Account + sync end-to-end against a FAKE Supabase (request interception). Proves our client's behaviour and the
// requests it sends, not that real Supabase answers identically; the real project gets its own check later.
import puppeteer from 'puppeteer-core';
const url = process.argv[2] || 'http://localhost:8765/index.html';
const HOST = 'https://mock.supabase.test';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
const results = []; const check = (n, ok, d = '') => { results.push(ok); console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (ok ? '' : '  -> ' + d)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- fake server (shared by both devices) ----
const DB = { feedback: [], users: [], profiles: [], records: [], tok: new Map(), log: [], clock: Date.now(), fail: null, nextId: 1 };
const stamp = () => new Date(DB.clock += 1000).toISOString();
const J = (req, o, status = 200) => req.respond({ status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: o === undefined ? '' : JSON.stringify(o) });
const session = (u) => { const t = 'tok' + DB.nextId++; DB.tok.set(t, u.id); const rt = 'rt' + DB.nextId++; (u.rts ||= new Set()).add(rt); return { access_token: t, refresh_token: rt, expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: u.id, email: u.email, user_metadata: { username: u.username } } }; };
function handle(req) {
  const u = new URL(req.url()), p = u.pathname, m = req.method(), q = u.searchParams;
  if (m === 'OPTIONS') return req.respond({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
  const body = req.postData() ? JSON.parse(req.postData()) : {};
  const auth = (req.headers().authorization || '').replace('Bearer ', ''), uid = DB.tok.get(auth);
  DB.log.push({ m, p, q: u.search, body, auth });
  if (DB.fail && DB.fail.test.test(p)) { const f = DB.fail; return J(req, { message: f.msg || 'boom' }, f.status || 500); }
  if (p === '/rest/v1/rpc/username_available') return J(req, !DB.users.some((x) => x.username === body.u));
  if (p === '/rest/v1/rpc/email_for_username') return J(req, DB.users.find((x) => x.username === body.u)?.email ?? null);
  if (p === '/auth/v1/signup') {
    if (DB.users.some((x) => x.email === body.email)) return J(req, { error_code: 'user_exists', msg: 'User already registered' }, 422);
    if (body.password.length < 8) return J(req, { error_code: 'weak_password', msg: 'weak' }, 422);
    const nu = { id: 'u' + DB.nextId++, email: body.email, password: body.password, username: body.data.username }; DB.users.push(nu);
    if (DB.confirm) return J(req, { id: nu.id, email: nu.email });
    return J(req, session(nu));
  }
  if (p === '/auth/v1/token') {
    if (q.get('grant_type') === 'password') { const x = DB.users.find((y) => y.email === body.email && y.password === body.password); return x ? J(req, session(x)) : J(req, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400); }
    const x = DB.users.find((y) => y.rts?.has(body.refresh_token)); return x ? J(req, session(x)) : J(req, { error_code: 'refresh_token_not_found', msg: 'x' }, 400);
  }
  if (p === '/auth/v1/logout') { DB.tok.delete(auth); return J(req, undefined, 204); }
  if (p === '/auth/v1/recover') return J(req, {});
  if (p === '/auth/v1/user') { const x = DB.users.find((y) => y.id === uid); if (!x) return J(req, { msg: 'bad jwt' }, 401); if (m === 'PUT') x.password = body.password; return J(req, { id: x.id, email: x.email }); }
  if (!uid) return J(req, { message: 'JWT expired', code: 'PGRST301' }, 401);
  if (p === '/rest/v1/profiles') return J(req, DB.users.filter((x) => x.id === uid).map((x) => ({ username: x.username })));
  if (p === '/rest/v1/rpc/delete_my_account') { DB.users = DB.users.filter((x) => x.id !== uid); DB.records = DB.records.filter((r) => r.user_id !== uid); return J(req, null); }
  if (p === '/rest/v1/feedback' && m === 'POST') { if (!['bug', 'idea', 'like'].includes(body.kind)) return J(req, { message: 'bad kind' }, 400); DB.feedback.push({ ...body, user_id: uid }); return J(req, undefined, 201); }
  if (p === '/rest/v1/records' && m === 'GET') {
    const gt = (q.get('updated_at') || '').replace(/^gt\./, ''); const off = +q.get('offset') || 0, lim = +q.get('limit') || 1000;
    const rows = DB.records.filter((r) => r.user_id === uid && (!gt || r.updated_at > gt)).sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
    return J(req, rows.slice(off, off + lim).map(({ user_id, ...r }) => r));
  }
  if (p === '/rest/v1/records' && m === 'POST') {
    for (const r of body) { if (r.user_id !== uid) return J(req, { message: 'new row violates row-level security policy' }, 403); const i = DB.records.findIndex((x) => x.user_id === uid && x.kind === r.kind && x.id === r.id); const row = { ...r, updated_at: stamp() }; i >= 0 ? (DB.records[i] = row) : DB.records.push(row); }
    return J(req, undefined, 201);
  }
  return J(req, { message: 'no route ' + p }, 404);
}

async function device(name) {
  const ctx = await browser.createBrowserContext(); const page = await ctx.newPage(); page.errs = [];
  await page.setViewport({ width: 420, height: 900 });
  page.on('pageerror', (e) => page.errs.push(name + ' pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && page.errs.push(name + ' console: ' + m.text()));
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? (page.promptAns ?? 'DELETE') : undefined));
  await page.setRequestInterception(true);
  page.on('request', (r) => (r.url().startsWith(HOST) ? handle(r) : r.continue()));
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.evaluate((cfg) => localStorage.setItem('liftbook.supabase', JSON.stringify(cfg)), { url: HOST, anonKey: 'anon_test' });
  await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__liftbook?.cloud());
  return page;
}
const click = (pg, sel) => pg.$eval(sel, (el) => el.click());
const setVal = (pg, sel, v) => pg.$eval(sel, (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
const st = (pg) => pg.evaluate(() => JSON.parse(JSON.stringify(window.__liftbook.state)));
const cstat = (pg) => pg.evaluate(() => { const c = window.__liftbook.cloud(); return { ...c.status, signedIn: c.signedIn, user: c.user }; });
const syncNow = (pg) => pg.evaluate(async () => { const c = window.__liftbook.cloud(); const idle = async () => { for (let i = 0; i < 100 && (c.busy || c.again); i++) await new Promise((r) => setTimeout(r, 50)); }; await idle(); await c.syncNow({ reason: 'test' }); await idle(); await new Promise((r) => setTimeout(r, 50)); await idle(); });
const toMore = (pg) => click(pg, '[data-tab="more"]');
const waitSel = (pg, s, t = 5000) => pg.waitForSelector(s, { timeout: t });
const addSession = (pg, id, kg) => pg.evaluate(async (id, kg) => { const S = window.__liftbook.state; S.sessions.push({ id, date: '2026-12-01', gymId: S.gymId, name: 'T', done: true, entries: [{ id: 'e' + id, exId: 'bench', sets: [{ w: kg, r: 5, warm: false }] }] }); window.__liftbook.save(); await window.__liftbook.flush(); }, id, kg);

// ===== Device A: welcome, sign up =====
const A = await device('A');
await waitSel(A, '.overlay, #overlay, [id*=overlay]', 3000).catch(() => {});
check('welcome sheet appears when configured and signed out', await A.evaluate(() => /Welcome to Liftbook/.test(document.body.innerText)));
await click(A, '[data-act="authopen"][data-v="up"]');
await setVal(A, '#au_user', 'Ram_X'); await setVal(A, '#au_email', 'ram@example.com'); await setVal(A, '#au_pw', 'short');
await click(A, '#authgo'); await sleep(200);
check('short password rejected before any network call', /at least 8/.test(await A.$eval('#autherr', (e) => e.textContent)) && !DB.log.some((l) => l.p === '/auth/v1/signup'));
await setVal(A, '#au_user', 'ab');
await setVal(A, '#au_pw', 'longenough1'); await click(A, '#authgo'); await sleep(200);
check('bad username rejected client-side', /Username/.test(await A.$eval('#autherr', (e) => e.textContent)));
await setVal(A, '#au_user', 'Ram_X'); await click(A, '#authgo');
await A.waitForFunction(() => window.__liftbook.cloud().signedIn, { timeout: 5000 });
check('sign-up signs in; username lowercased', (await cstat(A)).user.username === 'ram_x');
const su = DB.log.find((l) => l.p === '/auth/v1/signup'); check('signup body carries username in metadata', su.body.data.username === 'ram_x');
await addSession(A, 'sA1', 80); await syncNow(A);
check('local session uploaded', DB.records.some((r) => r.kind === 'sessions' && r.id === 'sA1' && !r.deleted));
check('uploaded rows carry the user id', DB.records.every((r) => r.user_id === DB.users[0].id));
const s = await st(A);
check('API keys / ai settings never uploaded', !JSON.stringify(DB.records).match(/"key"|gsk_|sk-or|groqKey/) && !DB.records.some((r) => r.kind === 'kv' && r.id === 'ai'));
check('status idle, nothing pending', (await cstat(A)).state === 'idle' && (await cstat(A)).pending === 0);

// ===== Account card UI =====
await toMore(A); await waitSel(A, '.acct');
const card = await A.$eval('.acct', (e) => e.innerText);
check('account card shows username, email and synced', /ram_x/.test(card) && /ram@example.com/.test(card) && /Synced/.test(card), card);

// ===== feedback =====
await click(A, '[data-act="fbopen"]'); await waitSel(A, '#fbform');
await click(A, '#fbgo'); await sleep(200);
check('feedback: empty message refused locally', /few words/.test(await A.$eval('#fberr', (e) => e.textContent)) && DB.feedback.length === 0);
await A.select('#fb_kind', 'bug'); await setVal(A, '#fb_msg', 'The rest timer did not start after ticking a set');
await A.$eval('#fbform', (f) => f.requestSubmit()); await sleep(400);
check('feedback sent with kind, message and meta', DB.feedback.length === 1 && DB.feedback[0].kind === 'bug' && /rest timer/.test(DB.feedback[0].message) && DB.feedback[0].meta.user === 'ram_x' && DB.feedback[0].meta.app && DB.feedback[0].user_id === DB.users[0].id);
check('feedback sheet closes and thanks', !(await A.$('#fbform')) && /Thanks/.test(await A.evaluate(() => document.body.innerText)));
check('no training data in feedback meta', !/sessions|weights|meals/.test(JSON.stringify(DB.feedback[0].meta)));

// ===== Device B: sign in by username, gets data =====
const B = await device('B');
await click(B, '[data-act="authopen"][data-v="in"]');
await setVal(B, '#au_login', 'RAM_X'); await setVal(B, '#au_pw', 'wrongpass1'); await click(B, '#authgo'); await sleep(300);
check('wrong password shows a plain message', /Wrong username\/email or password/.test(await B.$eval('#autherr', (e) => e.textContent)));
await setVal(B, '#au_login', 'ghost_user'); await click(B, '#authgo'); await sleep(300);
check('unknown username gives the same message', /Wrong username\/email or password/.test(await B.$eval('#autherr', (e) => e.textContent)));
await setVal(B, '#au_login', 'RAM_X'); await setVal(B, '#au_pw', 'longenough1'); await click(B, '#authgo');
await B.waitForFunction(() => window.__liftbook.cloud().signedIn, { timeout: 5000 });
await B.waitForFunction(() => window.__liftbook.state.sessions.some((x) => x.id === 'sA1'), { timeout: 5000 });
check('B pulled A\'s session after username sign-in', true);
// edit on B, tombstone on B, sync both ways
await B.evaluate(async () => { const S = window.__liftbook.state; S.sessions.find((x) => x.id === 'sA1').entries[0].sets[0].w = 85; window.__liftbook.save(); await window.__liftbook.flush(); });
await syncNow(B); await syncNow(A);
check('edit on B reaches A', (await st(A)).sessions.find((x) => x.id === 'sA1').entries[0].sets[0].w === 85);
await addSession(A, 'sA2', 70); await addSession(B, 'sB1', 60); await syncNow(A); await syncNow(B); await syncNow(A);
const ids = async (p) => (await st(p)).sessions.map((x) => x.id).sort().join();
check('concurrent adds on both devices converge', (await ids(A)) === (await ids(B)) && (await ids(A)).includes('sA2') && (await ids(A)).includes('sB1'), (await ids(A)) + ' / ' + (await ids(B)));
await B.evaluate(async () => { const S = window.__liftbook.state; S.sessions = S.sessions.filter((x) => x.id !== 'sB1'); window.__liftbook.save(); await window.__liftbook.flush(); });
await syncNow(B); await syncNow(A);
check('deletion propagates as tombstone', !(await ids(A)).includes('sB1') && DB.records.find((r) => r.id === 'sB1').deleted === true);

// ===== isolation: second user cannot see the first =====
const C = await device('C');
await click(C, '[data-act="authopen"][data-v="up"]');
await setVal(C, '#au_user', 'ram_x'); await setVal(C, '#au_email', 'other@example.com'); await setVal(C, '#au_pw', 'longenough1'); await click(C, '#authgo'); await sleep(300);
check('duplicate username refused', /taken/.test(await C.$eval('#autherr', (e) => e.textContent)));
await setVal(C, '#au_user', 'friend_1'); await click(C, '#authgo');
await C.waitForFunction(() => window.__liftbook.cloud().signedIn, { timeout: 5000 }); await syncNow(C);
check('second user sees none of the first user\'s sessions', !(await ids(C)).includes('sA1'));

// ===== offline, 401 refresh, rate limit =====
await A.setOfflineMode(true); await addSession(A, 'sOff', 50);
await A.evaluate(() => window.__liftbook.cloud().syncNow({ reason: 'test' })); await sleep(200);
let c = await cstat(A); check('offline: state offline, change counted as pending', c.state === 'offline' && c.pending >= 1, JSON.stringify(c));
await A.setOfflineMode(false); await syncNow(A);
check('back online: pending change uploads', DB.records.some((r) => r.id === 'sOff') && (await cstat(A)).pending === 0);
await A.evaluate(() => { const c = window.__liftbook.cloud(); c.auth.access_token = 'expired'; c.auth.expires_at = 0; });
await addSession(A, 'sRef', 40); await syncNow(A);
check('expired token refreshes transparently', DB.records.some((r) => r.id === 'sRef') && DB.log.some((l) => l.q.includes('grant_type=refresh_token')));
DB.fail = { test: /records/, status: 429, msg: 'rate limit' }; await addSession(A, 'sRate', 30); await syncNow(A);
c = await cstat(A); check('rate limit shows a plain error, keeps the change pending', c.state === 'error' && /Too many/.test(c.error) && c.pending >= 1, JSON.stringify(c));
DB.fail = null; await A.evaluate(() => window.__liftbook.cloud().syncNow({})); await sleep(300); await syncNow(A);
check('recovers after the error clears', (await cstat(A)).pending === 0 && DB.records.some((r) => r.id === 'sRate'));
await A.evaluate(() => { const c = window.__liftbook.cloud(); c.auth.access_token = 'junk'; c.auth.expires_at = 0; c.auth.refresh_token = 'dead'; });
await syncNow(A); c = await cstat(A);
check('dead refresh token signs out cleanly, data kept', !c.signedIn && (await st(A)).sessions.some((x) => x.id === 'sRef'));
await A.evaluate(() => { window.__liftbook.cloud().meta.userId = window.__liftbook.cloud().meta.userId; });

// ===== sign back in, user switching, password recovery =====
await A.reload({ waitUntil: 'networkidle0' }); await A.waitForFunction(() => window.__liftbook?.cloud());
await toMore(A); await click(A, '[data-act="authopen"][data-v="in"]');
await setVal(A, '#au_login', 'friend_1'); await setVal(A, '#au_pw', 'longenough1'); await click(A, '#authgo');
await A.waitForFunction(() => window.__liftbook.cloud().signedIn, { timeout: 5000 }); await syncNow(A);
check('switching account replaced local data (after confirm)', !(await ids(A)).includes('sA1'), await ids(A));
check('original user\'s cloud data untouched by the switch', DB.records.filter((r) => r.user_id === DB.users[0].id && !r.deleted).length > 0);
await click(A, '[data-act="signout"]'); await A.waitForFunction(() => !window.__liftbook.cloud().signedIn);
await toMore(A); await click(A, '[data-act="authopen"][data-v="in"]'); await click(A, '[data-act="authopen"][data-v="forgot"]'); await setVal(A, '#au_email', 'ram@example.com'); await click(A, '#authgo'); await sleep(300);
check('forgot password sends recover with redirect', DB.log.some((l) => l.p === '/auth/v1/recover' && l.body.email === 'ram@example.com' && decodeURIComponent(l.q).includes('redirect_to')));
const u0 = DB.users[0]; const rs = session(u0);
await A.evaluate((h) => { location.hash = h; }, `access_token=${rs.access_token}&refresh_token=${rs.refresh_token}&type=recovery&expires_in=3600`);
await A.reload({ waitUntil: 'networkidle0' }); await A.waitForFunction(() => window.__liftbook?.cloud());
const hasRec = await A.waitForSelector('#rc_pw', { timeout: 4000 }).then(() => true).catch(() => false);
check('recovery link opens the new-password sheet (hash)', hasRec);
if (hasRec) { await setVal(A, '#rc_pw', 'brandnew99'); await A.$eval('#recform', (f) => f.requestSubmit()); await A.waitForFunction(() => window.__liftbook.cloud().signedIn, { timeout: 5000 }); check('new password saved and signed in', DB.users[0].password === 'brandnew99'); check('token removed from URL', !(await A.evaluate(() => location.hash))); }

// ===== delete account =====
await toMore(A); await waitSel(A, '.acct details');
await A.$eval('.acct details', (d) => { d.open = true; });
const before = DB.users.length; await click(A, '[data-act="delacct"]'); await sleep(600);
check('delete account removes user and records server-side', DB.users.length === before - 1 && !DB.records.some((r) => r.user_id === u0.id));
check('after delete: signed out locally', !(await cstat(A)).signedIn);

// ===== email-confirm flow + unconfigured app =====
DB.confirm = true; const D = await device('D');
await click(D, '[data-act="authopen"][data-v="up"]'); await setVal(D, '#au_user', 'newbie'); await setVal(D, '#au_email', 'n@example.com'); await setVal(D, '#au_pw', 'longenough1'); await click(D, '#authgo'); await sleep(400);
check('email confirmation required: clear message, not signed in', /confirm/i.test(await D.$eval('#autherr', (e) => e.textContent)) && !(await cstat(D)).signedIn);
const E = await browser.createBrowserContext().then((x) => x.newPage()); await E.goto(url, { waitUntil: 'networkidle0' }); await E.evaluate(() => localStorage.setItem('liftbook.supabase', JSON.stringify({ disabled: true }))); await E.reload({ waitUntil: 'networkidle0' }); await E.waitForFunction(() => window.__liftbook);
check('no config: no welcome sheet, no account card', !(await E.evaluate(() => /Welcome to Liftbook/.test(document.body.innerText))) && (await E.evaluate(() => window.__liftbook.cloud().configured)) === false);

const errs = [A, B, C, D].flatMap((p) => p.errs);
check('no page errors on any device', errs.length === 0, errs.join(' | '));
await browser.close();
const bad = results.filter((x) => !x).length; console.log(`\n${results.length - bad}/${results.length} passed`); process.exit(bad ? 1 : 0);
