// Saves every entry in this browser, and optionally syncs them to a private GitHub repository.
// Each entry is kept as "list|document|field|..." -> [value, time saved], so two devices merge entry by entry: the newest wins.
{
  const KEY = "sitcom-year", SYNC = "sitcom-year-sync", FILE = "entries.json";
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
    save(d); tell(base.split("|")[0]); later(6000);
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

  /* ---------- sync with a private repository ---------- */
  const conf = () => json(SYNC, null);
  function set(s, m = "") { state = s; detail = m; watchers.forEach(f => f()); }
  async function api(c, path, o = {}, raw) {
    const r = await fetch(`https://api.github.com/repos/${c.repo}${path}`, { ...o, cache: "no-store", headers: { Authorization: `Bearer ${c.token}`, Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" } });
    if (!r.ok) throw Object.assign(new Error(r.status === 401 ? "GitHub didn't accept the token. It may have expired." : r.status === 403 ? "The token needs read and write access to Contents." : r.status === 404 ? "That repository wasn't found, or the token can't see it." : `GitHub answered with error ${r.status}.`), { status: r.status });
    return raw ? r.text() : r.json();
  }
  const b64 = s => { let o = ""; for (const b of new TextEncoder().encode(s)) o += String.fromCharCode(b); return btoa(o); };
  async function pass(c) {
    if ((await api(c, "")).private !== true) throw new Error("That repository is public. Use a private one so your entries stay yours.");
    let sha, remote = {};
    try {
      sha = (await api(c, `/contents/${FILE}`)).sha;
      const f = JSON.parse(await api(c, `/contents/${FILE}`, {}, true));
      if (!valid(f.entries)) throw new Error(`${FILE} in that repository isn't from this site.`);
      remote = f.entries;
    } catch (e) { if (e.status !== 404) throw e; }
    const here = all(), both = blend(here, remote);
    if (!same(both, here)) { save(both); tell(); }
    if (!same(both, remote)) await api(c, `/contents/${FILE}`, { method: "PUT", body: JSON.stringify({ message: "Update entries", content: b64(JSON.stringify({ app: "sitcom-year", version: 1, entries: both })), sha }) });
  }
  async function sync() {
    const c = conf(); clearTimeout(timer); if (!c) return;
    if (running) { again = true; return; }
    running = true; again = false; set("busy");
    try {
      for (let i = 0; ; i++) try { await pass(c); break; } catch (e) { if (i > 2 || ![409, 422].includes(e.status)) throw e; await new Promise(r => setTimeout(r, 600)); }
      set("ok");
    } catch (e) { set("bad", e instanceof TypeError ? "No connection to GitHub right now." : e.message); if (e instanceof TypeError) later(60000); }
    running = false; if (again) later(500);
  }
  function later(ms) { if (!conf()) return; clearTimeout(timer); timer = setTimeout(sync, ms); if (state !== "busy") set("wait"); }
  document.addEventListener("visibilitychange", () => { if (conf()) sync(); });
  addEventListener("online", sync);

  self.siteStore = {
    use: async n => n === "db" ? { doc, collection } : n === "user" ? { id: async () => "me" } : null,
    backup, restore, sync,
    count: () => Object.values(all()).filter(e => e[0] !== null && e[0] !== "" && e[0] !== false && e[0] !== 0).length,
    watch: f => watchers.add(f),
    status: () => ({ on: !!conf(), repo: conf()?.repo || "", state, detail }),
    label: () => !conf() ? "Saved on this device" : state === "ok" ? "Saved and synced" : state === "bad" ? "Saved here, not synced" : "Saved, syncing",
    async connect(repo, token) {
      repo = repo.trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$|\/$/g, ""); token = token.trim();
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Write the repository as name/repository.");
      if (!token) throw new Error("Paste the token too.");
      await pass({ repo, token });
      localStorage.setItem(SYNC, JSON.stringify({ repo, token })); set("ok");
    },
    disconnect() { localStorage.removeItem(SYNC); clearTimeout(timer); set(""); }
  };
  navigator.storage?.persist?.().catch(() => {});
  if (conf()) setTimeout(sync, 300);
}
