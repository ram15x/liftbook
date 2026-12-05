// Supabase auth + offline-first sync, with plain fetch (no client library). Local data is always the working copy;
// the cloud is a backup and a way to share one account between devices. See sync-core.js for the merge rules.
import { SUPABASE } from './config.js';
import * as Y from './sync-core.js';

const AUTH_KEY = 'liftbook.auth', META_KEY = 'liftbook.sync', OVERRIDE_KEY = 'liftbook.supabase';
const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: lives in memory only */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
};

// A localStorage override lets you point the app at another project (or a test server) without editing code.
export function getConfig() {
  const o = ls.get(OVERRIDE_KEY);
  if (o && o.disabled) return null;
  const c = o && o.url && o.anonKey ? o : SUPABASE;
  return c.url && c.anonKey ? { url: c.url.replace(/\/+$/, ''), anonKey: c.anonKey } : null;
}

// Turn GoTrue / PostgREST failures into sentences a person can act on.
export function explain(status, body, fallback = 'Something went wrong. Try again.') {
  const code = body?.error_code || body?.code || '', msg = String(body?.msg || body?.message || body?.error_description || body?.error || '');
  const m = {
    invalid_credentials: 'Wrong username/email or password.',
    user_already_exists: 'That email already has an account. Sign in instead.',
    email_exists: 'That email already has an account. Sign in instead.',
    weak_password: 'That password is too weak. Use at least 8 characters, not a common one.',
    email_not_confirmed: 'Confirm your email first (check your inbox and spam), then sign in.',
    over_request_rate_limit: 'Too many attempts. Wait a few minutes and try again.',
    over_email_send_rate_limit: 'Too many emails sent. Wait an hour and try again.',
    signup_disabled: 'Sign-ups are turned off for this project.',
    validation_failed: 'That email or password was rejected. Check them and try again.',
    same_password: 'Pick a password that is different from the old one.',
    user_not_found: 'That account no longer exists.',
    session_not_found: 'You were signed out. Sign in again.',
    refresh_token_not_found: 'You were signed out. Sign in again.',
    refresh_token_already_used: 'You were signed out. Sign in again.',
  }[code];
  if (m) return m;
  if (/database error saving new user/i.test(msg)) return 'That username is already taken or not allowed. Try another.';
  if (/rate limit/i.test(msg) || status === 429) return 'Too many attempts. Wait a few minutes and try again.';
  if (/password/i.test(msg) && /(short|least|weak)/i.test(msg)) return 'That password is too weak. Use at least 8 characters.';
  if (status >= 500) return 'The server had a problem. Try again in a moment.';
  return msg && msg.length < 140 ? msg : fallback;
}

export class Cloud {
  // opts: getState(), setState(raw) -> new state, resetLocal(), seedHashes(), blankKv(), onChange()
  constructor(opts) {
    this.o = opts; this.cfg = getConfig();
    this.auth = ls.get(AUTH_KEY); this.meta = ls.get(META_KEY) || Y.emptyMeta();
    this.status = { state: this.auth ? 'idle' : 'signedout', last: this.meta.last, error: '', pending: 0 };
    this.busy = false; this.again = false; this.timer = null; this.backoff = 0; this.tick = null; this.started = false;
  }
  get configured() { return !!this.cfg; }
  get signedIn() { return !!this.auth?.access_token; }
  get user() { return this.auth ? { id: this.auth.user.id, email: this.auth.user.email, username: this.auth.username || '' } : null; }
  saveAuth() { this.auth ? ls.set(AUTH_KEY, this.auth) : ls.del(AUTH_KEY); }
  saveMeta() { ls.set(META_KEY, this.meta); }
  emit(patch = {}) { Object.assign(this.status, patch); this.status.pending = this.pendingNow(); this.o.onChange?.(this.status); }
  pendingNow() { try { return Y.pendingCount(Y.localRecords(this.o.getState(), this.o.seedHashes()), this.meta); } catch (e) { return 0; } }

  // ---- HTTP ----
  async http(path, { method = 'GET', body, token, headers = {}, signal } = {}) {
    if (!this.cfg) throw Object.assign(new Error('Cloud sync is not set up for this app.'), { status: 0 });
    let res;
    try {
      res = await fetch(this.cfg.url + path, { method, signal, headers: { apikey: this.cfg.anonKey, Authorization: `Bearer ${token || this.cfg.anonKey}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    } catch (e) { throw Object.assign(new Error('You are offline or the server cannot be reached.'), { status: 0, offline: true }); }
    let data = null; const text = await res.text(); try { data = text ? JSON.parse(text) : null; } catch (e) { data = { message: text.slice(0, 200) }; }
    if (!res.ok) throw Object.assign(new Error(explain(res.status, data)), { status: res.status, body: data });
    return data;
  }
  async fresh() { // a valid access token, refreshing it first if it is about to expire
    if (!this.auth) throw Object.assign(new Error('Sign in first.'), { status: 401 });
    if (this.auth.expires_at - Date.now() / 1000 > 60) return this.auth.access_token;
    if (!this._refreshing) this._refreshing = this.refresh().finally(() => { this._refreshing = null; });
    await this._refreshing; return this.auth.access_token;
  }
  async refresh() {
    try {
      const s = await this.http('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: this.auth.refresh_token } });
      this.setSession(s, this.auth.username);
    } catch (e) {
      if (e.status === 400 || e.status === 401 || e.status === 403) { this.auth = null; this.saveAuth(); this.emit({ state: 'signedout', error: 'You were signed out. Sign in again; your data on this device is safe.' }); }
      throw e;
    }
  }
  async rest(path, opts = {}) { // authenticated call; one retry after a forced refresh on 401
    try { return await this.http(path, { ...opts, token: await this.fresh() }); }
    catch (e) { if (e.status !== 401 || !this.auth) throw e; this.auth.expires_at = 0; return this.http(path, { ...opts, token: await this.fresh() }); }
  }
  setSession(s, username) {
    this.auth = { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600), user: { id: s.user.id, email: s.user.email }, username: username || s.user?.user_metadata?.username || '' };
    this.saveAuth();
  }

  // ---- accounts ----
  async usernameAvailable(u) { return (await this.http('/rest/v1/rpc/username_available', { method: 'POST', body: { u } })) === true; }
  async signUp({ username, email, password }) {
    username = username.trim().toLowerCase(); email = email.trim();
    if (!Y.validUsername(username)) throw new Error('Username: 3 to 20 characters, lowercase letters, numbers or underscore.');
    if (!Y.validEmail(email)) throw new Error('Enter a valid email address.');
    if (password.length < 8) throw new Error('Password must be at least 8 characters.');
    if (!(await this.usernameAvailable(username))) throw new Error('That username is taken. Try another.');
    const s = await this.http('/auth/v1/signup', { method: 'POST', body: { email, password, data: { username } } });
    if (!s?.access_token) return { needsConfirm: true, email };
    return this.finishSignIn(s, username);
  }
  async signIn({ login, password }) {
    login = login.trim(); let email = login;
    if (!login || !password) throw new Error('Enter your username or email and your password.');
    if (!login.includes('@')) {
      const r = await this.http('/rest/v1/rpc/email_for_username', { method: 'POST', body: { u: login.toLowerCase() } });
      if (!r) throw new Error('Wrong username/email or password.'); // do not reveal which part was wrong
      email = r;
    }
    const s = await this.http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
    return this.finishSignIn(s, login.includes('@') ? '' : login.toLowerCase());
  }
  async finishSignIn(s, username) {
    const uid = s.user.id;
    if (this.meta.userId && this.meta.userId !== uid) {
      const pend = this.pendingNow();
      const ok = await this.o.confirmSwitch?.({ pending: pend });
      if (!ok) { try { await this.http('/auth/v1/logout', { method: 'POST', token: s.access_token }); } catch (e) { /* best effort */ } return { cancelled: true }; }
      await this.o.resetLocal(); this.meta = Y.emptyMeta(uid);
    } else if (!this.meta.userId) this.meta = Y.emptyMeta(uid);
    this.setSession(s, username);
    if (!this.auth.username) { try { const p = await this.rest('/rest/v1/profiles?select=username'); this.auth.username = p?.[0]?.username || ''; this.saveAuth(); } catch (e) { /* shown without it */ } }
    this.saveMeta(); this.emit({ state: 'idle', error: '' }); this.start();
    this.syncNow({ reason: 'sign-in' });
    return { ok: true };
  }
  async recover(email) {
    if (!Y.validEmail(email.trim())) throw new Error('Enter the email you signed up with.');
    await this.http('/auth/v1/recover?redirect_to=' + encodeURIComponent(location.origin + location.pathname), { method: 'POST', body: { email: email.trim() } });
  }
  async setPassword(password, session) {
    if (password.length < 8) throw new Error('Password must be at least 8 characters.');
    await this.http('/auth/v1/user', { method: 'PUT', token: session?.access_token || await this.fresh(), body: { password } });
    if (session) { // arrived from a reset-password link: this is now a signed-in session
      const u = await this.http('/auth/v1/user', { token: session.access_token });
      return this.finishSignIn({ ...session, user: u }, '');
    }
  }
  async signOut({ wipe = false } = {}) {
    if (this.signedIn) { try { await this.http('/auth/v1/logout', { method: 'POST', token: this.auth.access_token }); } catch (e) { /* offline: still sign out here */ } }
    this.auth = null; this.saveAuth(); clearInterval(this.tick); this.tick = null; this.started = false;
    if (wipe) { await this.o.resetLocal(); this.meta = Y.emptyMeta(); this.saveMeta(); }
    this.emit({ state: 'signedout', error: '' });
  }
  async sendFeedback({ kind, message, meta }) {
    message = String(message || '').trim();
    if (!['bug', 'idea', 'like'].includes(kind)) throw new Error('Pick what kind of feedback this is.');
    if (message.length < 3) throw new Error('Write a few words first.');
    if (message.length > 2000) throw new Error('Too long: keep it under 2000 characters.');
    await this.rest('/rest/v1/feedback', { method: 'POST', body: { kind, message, meta: meta || null }, headers: { Prefer: 'return=minimal' } });
  }
  async deleteAccount() {
    await this.rest('/rest/v1/rpc/delete_my_account', { method: 'POST', body: {} });
    this.auth = null; this.saveAuth(); this.meta = Y.emptyMeta(); this.saveMeta(); clearInterval(this.tick); this.tick = null; this.started = false;
    this.emit({ state: 'signedout', error: '' });
  }

  // ---- sync ----
  start() {
    if (!this.signedIn || this.started) return; this.started = true;
    this.tick = setInterval(() => { if (document.visibilityState === 'visible') this.syncNow({ reason: 'timer' }); }, 60000);
    addEventListener('online', () => this.syncNow({ reason: 'online' }));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.syncNow({ reason: 'visible' }); });
  }
  schedule(ms = 4000) { if (!this.signedIn) return; clearTimeout(this.timer); this.timer = setTimeout(() => this.syncNow({ reason: 'edit' }), ms); this.emit(); }
  async syncNow({ reason = 'manual' } = {}) {
    if (!this.signedIn || !this.cfg) return;
    if (this.busy) { this.again = true; return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { this.emit({ state: 'offline' }); return; }
    this.busy = true; this.emit({ state: 'syncing', error: '' });
    try {
      await this.pull(); await this.push();
      this.meta.last = Date.now(); this.saveMeta(); this.backoff = 0;
      this.emit({ state: 'idle', last: this.meta.last, error: '' });
    } catch (e) {
      if (e.offline) this.emit({ state: 'offline', error: '' });
      else if (this.auth) { this.emit({ state: 'error', error: e.message }); this.backoff = Math.min(300000, (this.backoff || 5000) * 2); clearTimeout(this.timer); this.timer = setTimeout(() => this.syncNow({ reason: 'retry' }), this.backoff); }
    } finally {
      this.busy = false;
      if (this.again && this.signedIn) { this.again = false; setTimeout(() => this.syncNow({ reason: 'queued' }), 300); }
    }
  }
  async pull() {
    let first = !this.meta.cursor, rows = [];
    const since = this.meta.cursor ? `&updated_at=gt.${encodeURIComponent(new Date(Date.parse(this.meta.cursor) - 10000).toISOString())}` : '';
    for (let off = 0; ; off += 500) {
      const page = await this.rest(`/rest/v1/records?select=kind,id,data,deleted,updated_at${since}&order=updated_at.asc,kind.asc,id.asc&limit=500&offset=${off}`);
      rows.push(...page); if (page.length < 500 || off > 50000) break;
    }
    // Everything below is synchronous: no edit can slip in between reading the state and replacing it.
    const S = this.o.getState(), local = Y.localRecords(S, this.o.seedHashes());
    if (first) this.meta.pendingT = Y.pristineKv(local, this.o.blankKv(), this.meta.pendingT);
    const plan = Y.planPull(rows, local, this.meta);
    this.meta.synced = plan.synced; this.meta.pendingT = plan.pendingT;
    if (plan.apply.length) {
      const S2 = this.o.setState(Y.applyOps(S, plan.apply));
      Y.settleApplied(plan.apply, Y.localRecords(S2, this.o.seedHashes()), this.meta.synced, this.meta.pendingT);
    }
    const max = rows.reduce((m, r) => (m && Date.parse(m) > Date.parse(r.updated_at) ? m : r.updated_at), this.meta.cursor);
    this.meta.cursor = max || this.meta.cursor || new Date(0).toISOString();
    this.saveMeta();
  }
  async push() {
    const local = Y.localRecords(this.o.getState(), this.o.seedHashes());
    const plan = Y.planPush(local, this.meta, Date.now());
    this.meta.pendingT = plan.pendingT; this.saveMeta();
    const uid = this.auth.user.id, jobs = [...plan.upserts.map((r) => ({ user_id: uid, kind: r.kind, id: r.id, data: r.data, deleted: false, _h: r.h })), ...plan.deletes.map((d) => ({ user_id: uid, kind: d.kind, id: d.id, data: null, deleted: true, _del: true }))];
    for (let i = 0; i < jobs.length; i += 100) {
      const chunk = jobs.slice(i, i + 100);
      await this.rest('/rest/v1/records?on_conflict=user_id,kind,id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: chunk.map(({ _h, _del, ...row }) => row) });
      for (const j of chunk) { const k = Y.keyOf(j.kind, j.id); if (j._del) delete this.meta.synced[k]; else this.meta.synced[k] = j._h; delete this.meta.pendingT[k]; }
      this.saveMeta();
    }
  }
}

// A password-reset email lands on the site with the new session in the URL fragment.
export function recoveryFromHash(hash = location.hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  if (p.get('type') !== 'recovery' || !p.get('access_token')) return null;
  return { access_token: p.get('access_token'), refresh_token: p.get('refresh_token') || '', expires_at: Number(p.get('expires_at')) || Math.floor(Date.now() / 1000) + Number(p.get('expires_in') || 3600) };
}
