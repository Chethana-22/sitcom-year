// Saves every entry in this browser and, once logged in, in an online database so every device shows the same.
// Each entry is kept as "list|document|field|..." -> [value, time saved], so two devices merge entry by entry: the newest wins.
{
  const KEY = "sitcom-year", SESSION = "sitcom-year-login";
  const lists = new Map(), watchers = new Set();
  let state = "", detail = "", timer = 0, running = false, again = false;

  const json = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const all = () => json(KEY, {});
  const own = path => path.split("/").slice(3).join("|");              // data/users/me/lists/mf/d3 -> lists|mf|d3
  const strip = path => own(path).replace(/^lists\|/, "");
  const leaves = (o, pre, out = {}) => { for (const [k, v] of Object.entries(o)) v && typeof v === "object" ? leaves(v, `${pre}|${k}`, out) : out[`${pre}|${k}`] = v; return out; };
  function docs(list) {
    const out = {};
    for (const [k, e] of Object.entries(all())) {
      const p = k.split("|"); if (p[0] !== list || e[0] === null) continue;
      let o = out[p[1]] ??= {};
      p.slice(2, -1).forEach(x => o = o[x] ??= {}); o[p.at(-1)] = e[0];
    }
    return out;
  }
  function save(d) {
    try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { throw { code: "quota_exceeded", message: "This browser's storage is full or switched off" }; }
  }
  function tell(only) {
    for (const [list, fns] of lists) if (!only || only === list) {
      const d = docs(list), meta = { fromCache: false, hasPendingWrites: false };
      const snap = { metadata: meta, docs: Object.keys(d).map(id => ({ id, exists: true, metadata: meta, data: () => d[id] })) };
      fns.forEach(f => f(snap));
    }
  }
  async function put(path, body, whole) {
    const base = strip(path), d = all(), t = Date.now(), next = leaves(body, base);
    if (whole) for (const k in d) if (k.startsWith(base + "|") && !(k in next) && d[k][0] !== null) d[k] = [null, t];
    for (const k in next) d[k] = [next[k], t];
    save(d); tell(base.split("|")[0]); later(1200);
  }
  const doc = path => ({ set: v => put(path, v, true), update: v => put(path, v), delete: () => put(path, {}, true) });
  const collection = path => { const list = strip(path); return { limit() { return this; }, onSnapshot(fn) { lists.has(list) || lists.set(list, new Set()); lists.get(list).add(fn); setTimeout(() => tell(list)); return () => lists.get(list).delete(fn); } }; };
  addEventListener("storage", e => { if (e.key === KEY) tell(); });

  /* ---------- merge, backup, restore ---------- */
  const valid = d => d && typeof d === "object" && !Array.isArray(d) && Object.entries(d).every(([k, e]) =>
    /^(himym|bbt|b99|mf|cal)(\|[A-Za-z0-9]+){2,5}$/.test(k) && Array.isArray(e) && e.length === 2 && (e[0] === null || ["string", "number", "boolean"].includes(typeof e[0])) && Number.isFinite(e[1]));
  const blend = (a, b) => { const o = { ...a }; for (const k in b) if (!o[k] || b[k][1] > o[k][1]) o[k] = b[k]; return o; };
  const same = (a, b) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every(x => b[x] && a[x][0] === b[x][0] && a[x][1] === b[x][1]); };
  const backup = () => JSON.stringify({ app: "sitcom-year", version: 1, saved: new Date().toISOString(), entries: all() });
  function restore(text) {
    let f; try { f = JSON.parse(text); } catch { throw new Error("That file isn't a backup from this site."); }
    if (f?.app !== "sitcom-year" || !valid(f.entries)) throw new Error("That file isn't a backup from this site.");
    const d = all(), t = Date.now(); let n = 0;
    for (const [k, [v]] of Object.entries(f.entries)) if (v !== null && d[k]?.[0] !== v) { d[k] = [v, t]; n++; }
    save(d); tell(); later(500); return n;
  }

  /* ---------- login and online database (Firebase, over its web API) ----------
     users/<login>/sets/<set> holds one tracker or one calendar month, as { data: entries as text, at: time saved }. */
  const { apiKey, projectId } = self.SITE_DB || {}, able = !!(apiKey && projectId);
  const AUTH = "https://identitytoolkit.googleapis.com/v1/accounts:", TOKEN = "https://securetoken.googleapis.com/v1/token", DATA = "https://firestore.googleapis.com/v1/";
  const root = `projects/${projectId}/databases/(default)/documents`;
  const ses = () => able ? json(SESSION, null) : null, on = () => !!ses()?.refresh;
  let pass = null, seen = {}, cursor = 0, who = "";              // short-lived key, what the database held last, newest time seen, whose
  const WORDS = {
    EMAIL_EXISTS: "That email already has a login. Choose Log in instead.", INVALID_EMAIL: "That email address doesn't look right.", MISSING_EMAIL: "Write your email first.",
    EMAIL_NOT_FOUND: "That email and password don't match.", INVALID_PASSWORD: "That email and password don't match.", INVALID_LOGIN_CREDENTIALS: "That email and password don't match.",
    WEAK_PASSWORD: "Use a password with at least 6 characters.", PASSWORD_DOES_NOT_MEET_REQUIREMENTS: "Use a longer password with a mix of characters.", MISSING_PASSWORD: "Write your password too.",
    TOO_MANY_ATTEMPTS_TRY_LATER: "Too many tries. Wait a few minutes, then try again.", USER_DISABLED: "This login has been switched off.",
    OPERATION_NOT_ALLOWED: "New logins are switched off for this site.", ADMIN_ONLY_OPERATION: "New logins are switched off for this site."
  };
  const GONE = ["TOKEN_EXPIRED", "USER_DISABLED", "USER_NOT_FOUND", "INVALID_REFRESH_TOKEN"];
  function set(s, m = "") { state = s; detail = m; watchers.forEach(f => f()); }
  async function call(url, body, o = {}) {
    const r = await fetch(url, { method: "POST", cache: "no-store", body: typeof body === "string" ? body : JSON.stringify(body), ...o, headers: { "Content-Type": "application/json", ...o.headers } });
    const j = await r.json().catch(() => null);
    if (r.ok) return j;
    const e = (Array.isArray(j) ? j[0] : j)?.error || {}, code = String(e.message || "").split(/[ :]/)[0];
    throw Object.assign(new Error(WORDS[code] || (r.status === 429 ? "The database has reached today's free limit. It will catch up tomorrow." : r.status === 403 ? "The database refused this login." : `The database answered with error ${r.status}.`)), { status: r.status, code, kind: e.status });
  }
  const auth = (what, body) => call(`${AUTH}${what}?key=${apiKey}`, body);
  function keep(uid, email, id, refresh, secs) { pass = { uid, id, until: Date.now() + (secs - 120) * 1000 }; localStorage.setItem(SESSION, JSON.stringify({ uid, email, refresh })); }
  async function key() {
    const s = ses(); if (!s?.refresh) throw new Error("Log in again to sync.");
    if (pass?.uid === s.uid && pass.until > Date.now()) return pass.id;
    try {
      const j = await call(`${TOKEN}?key=${apiKey}`, new URLSearchParams({ grant_type: "refresh_token", refresh_token: s.refresh }).toString(), { headers: { "Content-Type": "application/x-www-form-urlencoded" } });
      if (ses()?.uid !== s.uid) throw new Error("Log in again to sync.");
      keep(s.uid, s.email, j.id_token, j.refresh_token, +j.expires_in); return j.id_token;
    } catch (e) {
      if (GONE.includes(e.code)) { localStorage.setItem(SESSION, JSON.stringify({ uid: s.uid, email: s.email })); e.message = "Log in again to sync. Your entries are still on this device."; }
      throw e;
    }
  }
  const setOf = k => { const p = k.split("|"); return p[0] === "cal" ? `cal-${p[1]}` : p[0]; };
  const split = d => { const o = {}; for (const k in d) (o[setOf(k)] ??= {})[k] = d[k]; return o; };
  async function pull(uid) {
    const h = { headers: { Authorization: `Bearer ${await key()}` } }, q = { from: [{ collectionId: "sets" }], orderBy: [{ field: { fieldPath: "at" } }] };
    // look back a minute further than the newest change, so nothing saved at the same moment is missed
    if (cursor) q.where = { fieldFilter: { field: { fieldPath: "at" }, op: "GREATER_THAN_OR_EQUAL", value: { timestampValue: new Date(cursor - 60000).toISOString() } } };
    let got = {};
    for (const { document: x } of await call(`${DATA}${root}/users/${uid}:runQuery`, { structuredQuery: q }, h)) if (x) {
      const entries = JSON.parse(x.fields.data.stringValue); if (!valid(entries)) throw new Error("The database holds something this site can't read.");
      seen[x.name.split("/").pop()] = { time: x.updateTime, entries }; got = { ...got, ...entries }; cursor = Math.max(cursor, Date.parse(x.fields.at.timestampValue));
    }
    if (ses()?.uid !== uid) throw new Error("Log in again to sync.");
    const here = all(), both = blend(here, got);
    if (!same(both, here)) { save(both); tell(); }
  }
  async function push(uid) {
    const id = await key(), sets = Object.entries(split(all())).filter(([n, d]) => !seen[n] || !same(d, seen[n].entries));
    if (!sets.length || ses()?.uid !== uid) return;
    const body = JSON.stringify({ writes: sets.map(([n, d]) => ({
      update: { name: `${root}/users/${uid}/sets/${n}`, fields: { data: { stringValue: JSON.stringify(d) } } },
      updateTransforms: [{ fieldPath: "at", setToServerValue: "REQUEST_TIME" }],
      currentDocument: seen[n] ? { updateTime: seen[n].time } : { exists: false }       // refuses if another device saved in between
    })) });
    const j = await call(`${DATA}${root}:commit`, body, { keepalive: body.length < 60000 && new Blob([body]).size < 60000, headers: { Authorization: `Bearer ${id}` } });
    sets.forEach(([n, d], i) => seen[n] = { time: j.writeResults[i].updateTime || j.commitTime, entries: d });
  }
  const forget = uid => { who = uid; seen = {}; cursor = 0; };
  async function sync() {
    clearTimeout(timer); if (!on()) return;
    if (running) { again = true; return; }
    running = true; again = false; if (state !== "ok") set("busy");
    const { uid } = ses(); if (who !== uid) forget(uid);
    try {
      for (let i = 0; ; i++) try { if (!document.hidden || !cursor || i) await pull(uid); await push(uid); break; }   // leaving the page: send first
      catch (e) { if (i > 3 || !["ABORTED", "ALREADY_EXISTS", "FAILED_PRECONDITION", "NOT_FOUND"].includes(e.kind)) throw e; forget(uid); await new Promise(r => setTimeout(r, 300 + Math.random() * 500)); }
      set("ok");
    } catch (e) {
      const off = e instanceof TypeError; set("bad", off ? "No connection right now. Your entries are safe on this device and will sync later." : e.message);
      if (off || e.status >= 500) timer = setTimeout(sync, 30000);
    }
    running = false; if (again) later(300);
  }
  function later(ms) { if (!on()) return; clearTimeout(timer); timer = setTimeout(sync, document.hidden ? 0 : ms); if (state !== "busy") set("wait"); }
  async function idle() { while (running) await new Promise(r => setTimeout(r, 100)); }
  document.addEventListener("visibilitychange", sync);
  addEventListener("online", sync);
  addEventListener("storage", e => { if (e.key === SESSION) { pass = null; set(on() ? state : ""); } });
  setInterval(() => { if (!document.hidden) sync(); }, 30000);

  async function enter(what, email, password) {
    email = email.trim(); const old = ses();
    const j = await auth(what, { email, password, returnSecureToken: true });
    if (old?.uid && old.uid !== j.localId && Object.keys(all()).length) throw new Error(`This device still holds entries for ${old.email}. Log in with that email first, then log out.`);
    await idle(); forget(j.localId); keep(j.localId, j.email || email, j.idToken, j.refreshToken, +j.expiresIn);
    await sync();
  }
  self.siteStore = {
    use: async n => n === "db" ? { doc, collection } : n === "user" ? { id: async () => "me" } : null,
    backup, restore, sync,
    count: () => Object.values(all()).filter(e => e[0] !== null && e[0] !== "" && e[0] !== false && e[0] !== 0).length,
    watch: f => watchers.add(f),
    status: () => ({ able, on: on(), email: ses()?.email || "", state, detail }),
    label: () => !on() ? "Saved on this device" : state === "ok" ? "Saved to your login" : state === "bad" ? "Saved here, not synced" : "Saved, syncing",
    login: (email, password) => enter("signInWithPassword", email, password),
    create: (email, password) => enter("signUp", email, password),
    forgot: email => auth("sendOobCode", { requestType: "PASSWORD_RESET", email: email.trim() }).catch(e => { if (e.code !== "EMAIL_NOT_FOUND") throw e; }),
    async logout() {
      await idle(); await sync(); await idle();
      if (state !== "ok") throw new Error("Not logged out, because some entries haven't reached your login yet. " + detail);
      localStorage.removeItem(KEY); localStorage.removeItem(SESSION); pass = null; forget(""); clearTimeout(timer); tell(); set("");
    }
  };
  navigator.storage?.persist?.().catch(() => {});
  localStorage.removeItem("sitcom-year-sync");                        // the older GitHub sync kept its token here
  if (on()) setTimeout(sync, 100);
}
