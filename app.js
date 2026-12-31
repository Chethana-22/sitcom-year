{
  const $ = (q, r = document) => r.querySelector(q), $$ = (q, r = document) => [...r.querySelectorAll(q)];
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const main = $("#main"), KEYS = [...Object.keys(TRACKERS), "cal"];
  const dash = "\u2013";

  /* ---------- dates (always local) ---------- */
  const today = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const parse = s => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ""); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
  const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const gap = (a, b) => Math.round((b - a) / 864e5);
  const fmt = (d, o) => d.toLocaleDateString(undefined, o);
  const long = { weekday: "long", day: "numeric", month: "long" }, short = { day: "numeric", month: "short" };

  /* ---------- store: data/users/<me>/lists/<key>, one document per day ---------- */
  const S = {}, had = {}, ready = {}, dirty = new Map(), busy = new Set();
  const site = self.claude ? null : self.siteStore;
  let db = null, base = "", fails = 0, timer = 0, dead = false;
  for (const k of KEYS) { S[k] = {}; had[k] = new Set(); }
  const merge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = b[k] && typeof b[k] === "object" ? merge(o[k] && typeof o[k] === "object" ? o[k] : {}, b[k]) : b[k]; return o; };
  const read = ref => { const [k, id, ...p] = ref.split("|"); return p.reduce((o, x) => o?.[x], S[k][id]); };
  const status = (t, bad) => { const e = $("#status"); e.textContent = t; e.className = bad ? "bad" : ""; };
  function write(ref, v, wait = 0) {
    if (dead) return;
    const [k, id, ...p] = ref.split("|"), patch = p.reduceRight((o, x) => ({ [x]: o }), v), dk = k + "|" + id;
    S[k] = { ...S[k], [id]: merge(S[k][id] || {}, patch) };
    dirty.set(dk, merge(dirty.get(dk) || {}, patch));
    status("Saving");
    clearTimeout(timer); timer = setTimeout(flush, wait);
    sync();
  }
  function flush() {
    clearTimeout(timer);
    for (const [dk, patch] of [...dirty]) {
      const [k, id] = dk.split("|");
      if (busy.has(dk) || !ready[k] || !db) continue;
      busy.add(dk); dirty.delete(dk);
      const ref = db.doc(`${base}/${k}/${id}`);
      (had[k].has(id) ? ref.update(patch) : ref.set(S[k][id])).then(() => { had[k].add(id); fails = 0; busy.delete(dk); settle(); }, e => {
        busy.delete(dk); dirty.set(dk, merge(patch, dirty.get(dk) || {}));
        if (e?.code === "quota_exceeded") return status("Not saved: storage is full", true);
        if (["revoked", "not_granted", "capability_disabled", "capability_removed", "invalid_argument"].includes(e?.code)) return status("Not saved. Reload the page and try again", true);
        status("Not saved yet, trying again", true);
        timer = setTimeout(flush, Math.min(30000, 1500 * 2 ** fails++) + Math.random() * 500);
      });
    }
  }
  function settle() { if (dirty.size) flush(); else if (!busy.size) status(site ? site.label() : "All saved", site?.status().state === "bad"); }
  const pending = ref => { const [k, id] = ref.split("|"); return dirty.has(k + "|" + id) || busy.has(k + "|" + id); };
  function banner(t) { const b = $("#banner"); b.textContent = t; b.hidden = !t; }
  function lock(t) { dead = true; document.body.classList.add("locked"); status("Not saving", true); banner(t); render(); }

  async function connect() {
    const late = setTimeout(() => { if (!KEYS.every(k => ready[k])) { status("Can't reach your saved data yet", true); if (main.dataset.view === undefined) render(); } }, 10000);
    render();
    const use = (self.claude || site)?.use;
    const [d, u] = use ? await Promise.all([use("db"), use("user")]) : [];
    const id = d && u ? await u.id() : null;
    if (!d || !id) { clearTimeout(late); return lock("Saving is off in this view. Open this page while signed in to your Claude account to tick habits and write wins."); }
    db = d; base = `data/users/${id}/lists`;
    for (const k of KEYS) db.collection(`${base}/${k}`).limit(1000).onSnapshot(snap => {
      const next = {};
      had[k] = new Set(snap.metadata.hasPendingWrites ? had[k] : []);
      for (const x of snap.docs) { next[x.id] = x.data(); if (!x.metadata.hasPendingWrites) had[k].add(x.id); }
      for (const id in S[k]) if (busy.has(k + "|" + id) || dirty.has(k + "|" + id)) next[id] = merge(next[id] || {}, S[k][id]);
      S[k] = next;
      if (!snap.metadata.fromCache && !ready[k]) {
        ready[k] = true;
        if (KEYS.every(k => ready[k])) { clearTimeout(late); document.body.classList.add("ready"); settle(); }
        flush();
      }
      if (sig() !== lastSig && !document.activeElement?.closest("#main textarea,#main input")) render(); else sync();
    }, () => { clearTimeout(late); lock("The connection to your saved data was lost. Reload the page to carry on."); });
    let was = site?.status().on;
    site?.watch(() => { settle(); syncNote(); const is = site.status().on; if (is !== was && !$("#login")) { was = is; if (!is) asked = true; render(); } was = is; });
  }

  /* ---------- tracker maths ---------- */
  const setup = k => S[k].setup || {}, day = (k, n) => S[k]["d" + n] || {};
  const habits = k => Array.from({ length: 10 }, (_, i) => i).filter(i => (setup(k).h?.[i]?.n || "").trim());
  const hname = (k, i) => setup(k).h?.[i]?.n || "";
  const start = k => parse(setup(k).start);
  const now = k => { const s = start(k); return s ? gap(s, today()) + 1 : 0; };
  const dateOf = (k, n) => start(k) && plus(start(k), n - 1);
  const score = (k, n) => habits(k).filter(i => day(k, n).t?.[i]).length;
  const total = (k, i, a, b) => { let c = 0; for (let n = a; n <= b; n++) if (day(k, n).t?.[i]) c++; return c; };
  const live = k => habits(k).length > 0 && now(k) >= 1 && now(k) <= TRACKERS[k].days;
  const last = k => Math.max(0, Math.min(now(k), TRACKERS[k].days));
  function streaks(k) {
    let run = 0, best = 0, cur = 0; const L = last(k);
    for (let n = 1; n <= L; n++) { if (score(k, n)) best = Math.max(best, ++run); else { if (n === L) cur = run; run = 0; } }
    return { best, cur: L && score(k, L) ? run : cur };
  }
  const pagesOf = t => { const o = ["setup"]; t.ch.forEach((_, i) => { o.push("c" + i); t.ck.forEach((c, j) => { if ((i + 1) * t.span === c[0]) o.push("k" + j); }); }); return [...o, "fin"]; };
  const chapter = (t, n) => Math.floor((Math.min(Math.max(n, 1), t.days) - 1) / t.span);
  const home = k => !habits(k).length || !start(k) ? "setup" : now(k) > TRACKERS[k].days ? "fin" : "c" + chapter(TRACKERS[k], now(k));
  const sig = () => JSON.stringify([KEYS.map(k => ready[k] ? 1 : 0), Object.keys(TRACKERS).map(k => setup(k).h && [setup(k).start, habits(k), habits(k).map(i => hname(k, i))]), iso(today())]);
  let lastSig = "";

  /* ---------- calendar, any year ---------- */
  const calId = (y, m) => y === 2027 ? "m" + m : `y${y}m${m}`, yearId = y => y === 2027 ? "year" : "y" + y;
  const wins = (y, m) => S.cal[calId(y, m)]?.d || {};
  const years = () => [...new Set([today().getFullYear(), ...Object.keys(S.cal).map(k => /^(m\d+|year)$/.test(k) ? 2027 : +(/^y(\d{4})/.exec(k) || [])[1])])].filter(Boolean).sort((a, b) => b - a);
  const dots = w => String(w).toUpperCase().split("").join(`<i></i>`);
  const calCover = (y, pre = "") => `<div class="fcover">${img("friends-cover" + pre, 640, 905, `${y} calendar, The One With All The Wins`)}<div><em>a year of little wins</em><strong>${dots(y)}</strong><small>The One With All The Wins</small></div></div>`;
  let calY = 0, calM = 1;

  /* ---------- pieces ---------- */
  let paper = false;
  const field = (ref, label, o = {}) => paper ? `<div class="field ${o.cls || ""}"><span>${label}</span><p style="min-height:${o.line ? 1.5 : (o.rows || 4) * 1.5}em">${esc(o.type === "date" ? parse(read(ref)) && fmt(parse(read(ref)), { ...long, year: "numeric" }) : read(ref))}</p></div>` : `<label class="field ${o.cls || ""}"><span>${label}</span>${o.line
    ? `<input id="${ref}" data-f="${ref}" type="${o.type || "text"}" maxlength="${o.max || 200}" value="${esc(read(ref))}">`
    : `<textarea id="${ref}" data-f="${ref}" rows="${o.rows || 4}" maxlength="6000">${esc(read(ref))}</textarea>`}</label>`;
  const pbar = (k, p) => !site || paper ? "" : `<p class="acts print"><button class="btn" data-print="${k}|${p}">Print this page</button><button class="btn quiet" data-print="${k}|all${k === "cal" ? "|" + calY : ""}">Print ${k === "cal" ? "all of " + calY : "the whole tracker"}</button></p>`;
  const shape = k => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${TRACKERS[k].tick}"/></svg>`;
  const vars = (k, acc, tint) => `--acc:${acc};--tint:${tint};--hot:${TRACKERS[k].hot};--head:${TRACKERS[k].head};--body:${TRACKERS[k].body}`;
  const img = (name, w, h, alt, cls = "") => `<img class="${cls}" src="img/${name}.jpg" width="${w}" height="${h}" alt="${esc(alt)}">`;
  const calc = (name, ...a) => paper ? `<div class="calc">${CALC[name](...a)}</div>` : `<div data-c="${[name, ...a].join("|")}">${CALC[name](...a)}</div>`;
  const ticks = (k, n) => `<ul class="ticks">${habits(k).map(i => `<li><button data-t="${k}|d${n}|t|${i}" aria-pressed="false">${shape(k)}<span>${esc(hname(k, i))}</span></button></li>`).join("")}</ul>`;
  const moods = (k, n) => `<div class="moods" role="group" aria-label="Mood">${TRACKERS[k].moods.map((m, j) =>
    `<button data-m="${k}|d${n}|m" data-v="${j + 1}" aria-pressed="false"><img src="img/${k}-mood${j + 1}.jpg" width="160" height="160" alt=""><span>${m}</span></button>`).join("")}</div>`;

  const CALC = {
    prog(k) {
      const t = TRACKERS[k], h = habits(k).length, n = now(k);
      const txt = !h || !start(k) ? "Not started" : n < 1 ? `Starts ${fmt(start(k), short)}` : n > t.days ? "Finished" : `Day ${n} of ${t.days}`;
      return `<b>${txt}</b><i class="track"><i style="width:${last(k) && h ? last(k) / t.days * 100 : 0}%"></i></i>`;
    },
    score: (k, n) => { const s = score(k, n), h = habits(k).length; return `<strong>${s}</strong> of ${h}${s === h && h ? ", all done" : " done"}`; },
    streak: k => { const s = streaks(k), d = n => `${n} ${n === 1 ? "day" : "days"}`; return `<p><strong>${d(s.cur)}</strong>current streak</p><p><strong>${d(s.best)}</strong>longest streak</p>`; },
    foot: (k, a, b) => { let c = ""; for (let n = +a; n <= +b; n++) c += `<td>${n <= now(k) ? score(k, n) : ""}</td>`; return c; },
    bars(k, a, b) {
      const len = b - a + 1;
      return habits(k).map(i => { const c = total(k, i, +a, +b); return `<div class="bar"><span>${esc(hname(k, i))}</span><i class="track"><i style="width:${c / len * 100}%"></i></i><b>${c} / ${len}</b></div>`; }).join("") || `<p>Your totals show up here once you've added habits.</p>`;
    },
    wins(y) {
      let c = 0; for (let m = 1; m <= 12; m++) c += Object.values(wins(+y, m)).filter(x => x.trim()).length;
      return `<b>${c} ${c === 1 ? "win" : "wins"} written</b><i class="track"><i style="width:${c / 366 * 100}%"></i></i>`;
    },
    list() {
      const q = ($("#q")?.value || "").trim().toLowerCase(), out = [];
      for (const y of years()) for (let m = 1; m <= 12; m++) for (let d = 1; d <= 31; d++) { const x = (wins(y, m)[d] || "").trim(); if (x && x.toLowerCase().includes(q)) out.push([y, m, d, x]); }
      return out.map(([y, m, d, x]) => `<a href="#friends-${y}m${m}" style="--acc:${MONTHS[m - 1][1]}"><b>${d} ${MONTHS[m - 1][0]} ${y}</b><span>${esc(x)}</span></a>`).join("") || `<p>${q ? "No wins match that." : "Wins you write in the calendar collect here."}</p>`;
    },
    month: (y, m) => Object.entries(wins(+y, +m)).filter(([, x]) => x.trim()).sort((a, b) => a[0] - b[0]).map(([d, x]) => `<button data-pick="${d}"><b>${fmt(new Date(y, m - 1, d), { weekday: "short", day: "numeric" })}</b><span>${esc(x.trim())}</span></button>`).join("") || "<p>Tap a day to write its win.</p>",
    mini: (y, m) => minis(+y, +m)
  };
  function minis(y, m) {
    const lead = new Date(y, m - 1, 1).getDay(), n = new Date(y, m, 0).getDate(), d = wins(y, m);
    return `<div class="mini">${"SMTWTFS".split("").map(x => `<b>${x}</b>`).join("")}${"<i></i>".repeat(lead)}${Array.from({ length: n }, (_, i) => `<span class="${(d[i + 1] || "").trim() ? "has" : ""}">${i + 1}</span>`).join("")}</div>`;
  }

  /* ---------- views ---------- */
  function viewHome() {
    const d = today(), y = d.getFullYear(), m = d.getMonth() + 1, on = Object.keys(TRACKERS).filter(live);
    const posters = [["friends", `Friends ${y}`, calc("wins", y)], ...Object.keys(TRACKERS).map(k => [k, TRACKERS[k].name, calc("prog", k), `${TRACKERS[k].name}, ${TRACKERS[k].days} days`])];
    const win = `<section class="card win" style="--acc:${MONTHS[m - 1][1]};--tint:${MONTHS[m - 1][2]};--head:'Permanent Marker';--body:'DM Sans'"><h2>Today's win</h2>${field(`cal|${calId(y, m)}|d|${d.getDate()}`, "One good thing from today", { rows: 5 })}<a class="go" href="#friends-${y}m${m}">Open ${MONTHS[m - 1][0]}</a></section>`;
    return `<div class="home"><h1>${fmt(d, long)}</h1>
      <div class="posters">${posters.map(([k, n, c, alt]) => `<a href="#${k}">${k === "friends" ? calCover(y) : img(k + "-cover", 640, 905, alt)}<span>${n}</span>${c}</a>`).join("")}</div>
      <div class="cards">${win}${on.map(k => { const t = TRACKERS[k], n = now(k), c = t.ch[chapter(t, n)];
        return `<section class="card" style="${vars(k, c[1], c[2])}"><h2>${t.name}</h2><p class="sub">Day ${n} of ${t.days}</p>${ticks(k, n)}<div class="score">${calc("score", k, n)}</div>${moods(k, n)}<a class="go" href="#${k}">Open the tracker</a></section>`; }).join("")}
      ${on.length ? "" : `<section class="card empty"><h2>Pick a tracker to start</h2><p>Choose a poster, add up to 10 habits and a start date. Today's checklist then appears right here every day.</p></section>`}</div></div>`;
  }
  const viewTrackers = () => `<div class="home"><h1>Pick a tracker</h1><div class="posters all">${Object.keys(TRACKERS).map(k => `<a href="#${k}">${img(k + "-cover", 640, 905, `${TRACKERS[k].name}, ${TRACKERS[k].days} days`)}<span>${TRACKERS[k].name}</span>${calc("prog", k)}</a>`).join("")}</div></div>`;
  const picked = {};
  function dayCard(k, n) {
    const d = dateOf(k, n), t = TRACKERS[k], a = chapter(t, n) * t.span + 1;
    const nav = `<div class="step"><button data-day="${n - 1}" ${n <= a ? "disabled" : ""} aria-label="Day before">&lsaquo;</button><h2>Day ${n}<small>${fmt(d, long)}${n === now(k) ? ", today" : ""}</small></h2><button data-day="${n + 1}" ${n >= a + t.span - 1 || n >= now(k) ? "disabled" : ""} aria-label="Day after">&rsaquo;</button></div>`;
    if (n > now(k)) return `<section class="day"><h2>${now(k) < 1 ? "You start on" : "These days open on"} ${fmt(d, long)}</h2><p>${now(k) < 1 ? "Your checklist opens that morning." : "You can tick each day once it arrives."}</p></section>`;
    return `<section class="day" data-n="${n}">${nav}${ticks(k, n)}<div class="score">${calc("score", k, n)}</div>${moods(k, n)}</section>`;
  }
  function viewTracker(k, p) {
    const t = TRACKERS[k], pages = pagesOf(t); if (!pages.includes(p)) p = home(k);
    let acc = t.acc, tint = t.tint, pic, alt, body, h;
    const label = x => x === "setup" ? "Set up" : x === "fin" ? `Day ${t.days}` : x[0] === "k" ? `Day ${t.ck[x[1]][0]} check-in` : `${x[1] * t.span + 1}${dash}${(+x[1] + 1) * t.span}`;
    const need = `<section class="block"><h2>Add your habits first</h2><p>Name your habits and pick a start date, then this page fills in.</p><a class="btn" href="#${k}-setup">Set it up</a></section>`;
    const isSet = habits(k).length && start(k);
    if (p === "setup") {
      h = [1400, { himym: 713, bbt: 706, b99: 720, mf: 680 }[k]]; alt = t.setup;
      const others = Object.keys(TRACKERS).filter(o => o !== k && habits(o).length), rw = [...t.ck.map(c => c[0]), t.days];
      body = `<section class="block"><h2>My habits</h2><p>Up to 10. Fewer is fine.</p>
        ${others.length && !habits(k).length ? `<p class="copy">Use the same habits as ${others.map(o => `<button class="btn quiet" data-copy="${o}">${TRACKERS[o].name}</button>`).join("")}</p>` : ""}
        <div class="habits"><div class="hh"><span>Habit</span><span>When</span><span>On a bad day, at least</span></div>${Array.from({ length: 10 }, (_, i) =>
          `<div><b>${i + 1}</b>${["n", "w", "m"].map((f, j) => paper ? `<p class="ln">${esc(read(`${k}|setup|h|${i}|${f}`))}</p>` : `<input id="${k}-h${i}${f}" data-f="${k}|setup|h|${i}|${f}" maxlength="80" aria-label="${["Habit", "When", "On a bad day, at least"][j]} ${i + 1}" placeholder="${["Habit", "When", "On a bad day, at least"][j]}" value="${esc(read(`${k}|setup|h|${i}|${f}`))}">`).join("")}</div>`).join("")}</div></section>
        <section class="block two"><div>${field(`${k}|setup|start`, "Day 1 is", { line: 1, type: "date" })}<p class="acts"><button class="btn" data-begin="${k}">Start today</button><a class="btn quiet" href="#${k}-c0">Go to day 1</a></p>${field(`${k}|setup|why`, t.why)}</div>
        <div class="rewards"><h2>Rewards</h2>${rw.map(n => field(`${k}|setup|r|${n}`, `Day ${n}`, { line: 1 })).join("")}</div></section>
        <section class="block end"><button class="btn quiet" data-ask="${k}">Clear all ticks and notes</button><p hidden>This removes every tick, mood and note in this tracker for good. Your habits stay. <button class="btn" data-wipe="${k}">Clear them</button> <button class="btn quiet" data-keep>Keep them</button></p></section>`;
    } else if (p[0] === "c") {
      const c = +p[1], a = c * t.span + 1, b = a + t.span - 1; [alt, acc, tint] = t.ch[c]; h = [1400, k === "b99" ? 627 : k === "mf" ? 600 : 613];
      if (!isSet) body = need; else {
        const sel = picked[k] >= a && picked[k] <= Math.min(b, now(k)) ? picked[k] : now(k) >= a ? Math.min(b, now(k)) : a, N = Array.from({ length: t.span }, (_, i) => a + i);
        body = `<div class="split"><div id="day">${dayCard(k, sel)}</div><aside>${calc("streak", k)}<h2>${t.chart}</h2><svg id="chart" data-k="${k}" data-a="${a}" data-b="${b}" role="img" aria-label="Habits done each day"></svg></aside></div>
          <section class="block"><h2>Daily checklist, days ${a}${dash}${b}</h2><div class="scroll"><table class="grid"><thead><tr><th class="name">Habit</th>${N.map(n => `<th><button data-day="${n}" ${n > now(k) ? "disabled" : ""}>${n}<small>${fmt(dateOf(k, n), short)}</small></button></th>`).join("")}</tr></thead>
          <tbody>${habits(k).map(i => `<tr><th class="name">${esc(hname(k, i))}</th>${N.map(n => `<td class="${n % 5 ? "" : "five"}"><button data-t="${k}|d${n}|t|${i}" aria-pressed="false" ${n > now(k) ? "disabled" : ""} aria-label="${esc(hname(k, i))}, day ${n}">${shape(k)}</button></td>`).join("")}</tr>`).join("")}</tbody>
          <tfoot><tr><th class="name">Score out of ${habits(k).length}</th>${N.map(n => `<td data-s="${n}"></td>`).join("")}</tr><tr><th class="name">Mood</th>${N.map(n => `<td data-mood="${n}"></td>`).join("")}</tr></tfoot></table></div></section>
          <section class="block">${field(`${k}|notes|${p}`, t.note)}</section>`;
      }
    } else if (p[0] === "k") {
      const c = t.ck[p[1]], a = p[1] === "0" ? 1 : t.ck[0][0] + 1; [, alt, acc, tint] = c; h = [1400, k === "himym" ? 866 : k === "mf" ? 747 : 773];
      body = `<section class="block"><h2>Days ${a}${dash}${c[0]}, habit by habit</h2>${calc("bars", k, a, c[0])}</section><section class="block three">${c[4].map((l, j) => field(`${k}|notes|${p}n${j}`, l, { rows: 6 })).join("")}</section>`;
    } else {
      h = [1400, { himym: 640, bbt: 640, b99: 667, mf: 680 }[k]]; alt = t.fin[0];
      body = `<section class="block"><h1>${t.fin[0]}</h1><h2>All ${t.days} days, habit by habit</h2>${calc("bars", k, 1, t.days)}</section>
        ${t.bonus ? `<section class="block nine"><div><h2>Nine more makes ninety-nine</h2><p>Bonus round. One badge a day.</p></div><div>${[91, 92, 93, 94, 95, 96, 97, 98, 99].map(n => `<button data-t="b99|notes|x|${n}" aria-pressed="false" aria-label="Bonus day ${n}">${shape(k)}<span>${n}</span></button>`).join("")}</div></section>` : ""}
        <section class="block ${t.fin[1].length === 3 ? "three" : "two"}">${t.fin[1].map((l, j) => field(`${k}|notes|f${j}`, l, { rows: 6 })).join("")}</section>`;
    }
    pic = img(`${k}-${p}`, ...h, `${alt}, a photo collage from ${t.show}`, "hero");
    return `<div class="view" style="${vars(k, acc, tint)}"><div class="tabs scroll" role="navigation" aria-label="${t.name} pages">${pages.map(x => `<a href="#${k}-${x}" ${x === p ? 'aria-current="page"' : ""}>${label(x)}</a>`).join("")}</div>${pic}<div class="body">${body}${pbar(k, p)}</div></div>`;
  }
  let pickDay = 0;
  function viewCal(p) {
    const d = today(), at = /^(\d{4})(?:m([1-9]|1[0-2]))?$/.exec(p || "");
    const y = at ? +at[1] : d.getFullYear(), m = at ? +at[2] || 0 : d.getMonth() + 1; calY = y; calM = m; p = m ? `${y}m${m}` : String(y);
    const here = 'aria-current="page"', go = (y, m, t) => `<a class="btn quiet" href="#friends-${y}${m ? "m" + m : ""}">${t}</a>`;
    const tabs = `<div class="tabs scroll" role="navigation" aria-label="Months"><a href="#friends-${y}" ${m ? "" : here}>${y}</a>${MONTHS.map((M, i) => `<a href="#friends-${y}m${i + 1}" ${m === i + 1 ? here : ""}>${M[0].slice(0, 3)}</a>`).join("")}</div>`;
    const st = (a, t) => `--acc:${a};--tint:${t};--hot:#F2B705;--head:'Permanent Marker';--body:'DM Sans'`;
    if (!m) return `<div class="view cal" style="${st("#3F2A55", "#EFE9F5")}">${tabs}<div class="body"><div class="mt"><h1 aria-label="${y}">${dots(y)}</h1><p>a year of little wins</p></div>
      <p class="acts">${go(y - 1, 0, y - 1)}${go(y + 1, 0, y + 1)}${y === d.getFullYear() ? "" : go(d.getFullYear(), 0, "This year")}</p>
      <div class="year">${MONTHS.map((M, i) => `<a href="#friends-${y}m${i + 1}" style="--acc:${M[1]};--tint:${M[2]}"><h2>${M[0]}</h2>${calc("mini", y, i + 1)}</a>`).join("")}</div>
      <section class="block">${field(`cal|${yearId(y)}|wins`, "The wins I'm proudest of", { rows: 6 })}</section>
      ${paper ? "" : `<section class="block"><h2>Every win so far</h2><label class="field"><span>Search your wins, all years</span><input id="q" type="search"></label><div class="wins" data-c="list">${CALC.list()}</div></section>`}${pbar("cal", p)}</div></div>`;
    const M = MONTHS[m - 1], id = calId(y, m), lead = new Date(y, m - 1, 1).getDay(), n = new Date(y, m, 0).getDate(), tail = (7 - (lead + n) % 7) % 7;
    const td = !paper && d.getFullYear() === y && d.getMonth() + 1 === m ? d.getDate() : 0;
    if (!(pickDay >= 1 && pickDay <= n)) pickDay = td || 1;
    const back = m > 1 ? [y, m - 1] : [y - 1, 12], next = m < 12 ? [y, m + 1] : [y + 1, 1], nm = ([a, b]) => MONTHS[b - 1][0] + (a === y ? "" : " " + a);
    return `<div class="view cal" style="${st(M[1], M[2])}">${tabs}${img("friends-m" + m, 1400, 670, `${M[0]}, a photo collage from Friends`, "hero")}<div class="body">
      <div class="mt"><h1 aria-label="${M[0]}">${dots(M[0])}</h1><p>${esc(M[3])} <b>${y}</b></p></div>
      <div class="month r${(lead + n + tail) / 7}">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(x => `<b>${x}</b>`).join("")}${lead ? `<q style="grid-column:span ${lead}">${lead > 1 ? esc(M[4].replace("{year}", y)) : ""}</q>` : ""}
      ${Array.from({ length: n }, (_, i) => { const ref = `cal|${id}|d|${i + 1}`; return `<div class="c ${(lead + i) % 7 ? "" : "sun"} ${i + 1 === td ? "td" : ""}" data-d="${i + 1}"><button data-pick="${i + 1}" aria-label="${i + 1} ${M[0]}">${i + 1}</button>${paper ? `<p>${esc(read(ref))}</p>` : `<textarea data-f="${ref}" maxlength="6000" aria-label="${i + 1} ${M[0]}">${esc(read(ref))}</textarea>`}</div>`; }).join("")}${tail ? `<q style="grid-column:span ${tail}"></q>` : ""}</div>
      ${paper ? "" : `<div id="pick">${pickBox()}</div><section id="mwins"><h2>Wins in ${M[0]}</h2><div class="wins">${calc("month", y, m)}</div></section>`}
      <p class="acts">${go(...back, nm(back))}${go(...next, nm(next))}</p>${pbar("cal", p)}</div></div>`;
  }
  const pickBox = () => field(`cal|${calId(calY, calM)}|d|${pickDay}`, fmt(new Date(calY, calM - 1, pickDay), long), { rows: 5 });

  /* ---------- printing: the same pages, drawn for A4 with what you wrote ---------- */
  const sheets = {
    page: (k, p) => k === "cal" ? viewCal(p) : viewTracker(k, p),
    cover: (k, y) => `<div class="view full">${k === "cal" ? calCover(y, "-print") : img(`${k}-cover-print`, 1427, 2020, "Cover")}</div>`,
    whole: (k, y) => [sheets.cover(k, y), ...(k === "cal" ? [String(y), ...MONTHS.map((_, i) => `${y}m${i + 1}`)] : pagesOf(TRACKERS[k])).map(p => sheets.page(k, p))]
  };
  async function print(b) {
    const [k, p, y] = b.dataset.print.split("|"), was = b.textContent; b.disabled = true; b.textContent = "Getting pages ready";
    flush(); paper = true;
    let html; try { html = k === "all" ? [...years().flatMap(y => sheets.whole("cal", y)), ...Object.keys(TRACKERS).filter(x => habits(x).length).flatMap(x => sheets.whole(x))] : p === "all" ? sheets.whole(k, +y) : [sheets.page(k, p)]; } finally { paper = false; if (main.dataset.view === "friends") { const w = /^(\d{4})(?:m(\d+))?$/.exec(route()[1] || ""); calY = w ? +w[1] : today().getFullYear(); calM = w ? +w[2] || 0 : today().getMonth() + 1; } }
    const box = $("#paper"); box.innerHTML = html.map(h => `<section class="sheet">${h}</section>`).join("");
    for (const t of $$("[data-t]", box)) t.setAttribute("aria-pressed", String(!!read(t.dataset.t)));
    for (const s of $$(".sheet", box)) { const g = $(".grid", s), c = $("svg[data-k]", s); if (g && c) marks(g, c.dataset.k); if (c) chart(c); }
    await Promise.all($$("img", box).map(i => i.decode().catch(() => {}))); await document.fonts.ready;
    b.disabled = false; b.textContent = was; self.print();
  }
  /* ---------- save and print page ---------- */
  function viewData() {
    const s = site.status(), on = Object.keys(TRACKERS).filter(k => habits(k).length);
    return `<div class="view data" style="--acc:#38225C;--tint:#EFE9F5;--hot:#F7CB2D;--head:'Permanent Marker';--body:'DM Sans'"><div class="body"><h1>Save and print</h1>
      <section class="block"><h2>Print</h2><p>Pages come out in A4 with everything you've ticked and written. Turn on background graphics in the print window to keep the colours.</p>
        <p class="acts"><button class="btn" data-print="all|all">Print everything</button>${years().map(y => `<button class="btn quiet" data-print="cal|all|${y}">Friends ${y}</button>`).join("")}${on.map(k => `<button class="btn quiet" data-print="${k}|all">${TRACKERS[k].name}</button>`).join("")}</p></section>
      ${s.able ? `<section class="block"><h2>Your login</h2>${s.on ? `<p>Logged in as <b>${esc(s.email)}</b>. Log in with the same email on any device to see the same entries.</p>
        <p class="acts"><button class="btn" data-act="sync">Sync now</button><button class="btn quiet" data-act="logout">Log out</button></p>` : `<p>Your entries are only on this device. Log in to keep them online and see them on every device.</p><p class="acts"><button class="btn" data-act="login">Log in</button></p>`}
        <p id="syncNote" role="status"></p></section>` : ""}
      <section class="block"><h2>Back up</h2><p>${s.on ? "Your entries are kept with your login. A backup is an extra copy in a file of your own." : "Your entries are saved in this browser on this device. Clearing browsing data erases them, and Safari can too after a week without a visit, so keep a backup."}</p>
        <p class="acts"><button class="btn${s.able ? " quiet" : ""}" data-act="save">Download a backup</button><label class="btn quiet" for="file">Restore from a backup</label><input id="file" type="file" accept=".json,application/json"></p><p id="fileNote" role="status"></p></section></div></div>`;
  }
  /* ---------- login page ---------- */
  let mode = "in", asked = false;
  const later = () => { try { return localStorage.getItem("sitcom-year-later") === "1"; } catch { return true; } };
  const gate = () => { const s = site?.status(); return !!s?.able && !s.on && (asked || !later()); };
  function viewLogin() {
    const up = mode === "up", reset = mode === "reset", n = site.count();
    return `<div class="login"><div class="lpics" aria-hidden="true">${["himym", "bbt", "b99", "mf"].map(k => img(`${k}-mood5`, 160, 160, "")).join("")}</div>
      <h1>${up ? "Create your login" : reset ? "Reset your password" : "Log in to your year"}</h1>
      <p>${reset ? "Write your email and you'll get a link to choose a new password." : up ? "One login keeps your wins and habits together on every device." : "Your wins and habits, the same on every device."}${!reset && n ? ` The ${n} ${n === 1 ? "entry" : "entries"} already on this device will be added to it.` : ""}</p>
      <form id="login"><label class="field"><span>Email</span><input id="email" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" required value="${esc($("#email")?.value || site.status().email)}"></label>
      ${reset ? "" : `<label class="field"><span>Password</span><input id="password" type="password" autocomplete="${up ? "new" : "current"}-password" required minlength="${up ? 8 : 1}"></label>${up ? "<small>At least 8 characters</small>" : ""}`}
      <button class="btn">${up ? "Create login" : reset ? "Send the link" : "Log in"}</button><p id="loginNote" role="status"></p></form>
      <p class="alt">${mode === "in" ? `<button data-act="up">Create a login</button><button data-act="reset">Forgot password</button>` : `<button data-act="in">Back to log in</button>`}<button data-act="skip">Use without a login</button></p></div>`;
  }
  function syncNote(t) { const n = $("#syncNote"); if (!n) return; const s = site.status(); n.textContent = t ?? (s.state === "bad" ? s.detail : s.state === "ok" ? "Everything is synced." : s.state ? "Syncing" : ""); }
  async function act(a, b) {
    if (a === "sync") { flush(); site.sync(); }
    if (["in", "up", "reset"].includes(a)) { mode = a; render(); $("#email").focus(); }
    if (a === "login") { asked = true; mode = "in"; render(); }
    if (a === "skip") { asked = false; localStorage.setItem("sitcom-year-later", "1"); render(); }
    if (a === "logout") {
      flush(); b.disabled = true; syncNote("Logging out");
      try { await site.logout(); asked = false; localStorage.removeItem("sitcom-year-later"); mode = "in"; render(); } catch (x) { b.disabled = false; syncNote(x.message); }
    }
    if (a === "save") {
      flush(); const u = URL.createObjectURL(new Blob([site.backup()], { type: "application/json" })), l = document.createElement("a");
      l.href = u; l.download = `sitcom-year-${iso(today())}.json`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 5000);
      $("#fileNote").textContent = `Backup made with ${site.count()} entries.`;
    }
  }
  main.addEventListener("change", async e => {
    if (e.target.id !== "file" || !e.target.files[0]) return;
    try { const n = site.restore(await e.target.files[0].text()); $("#fileNote").textContent = n ? `${n} entries restored.` : "Nothing to restore, everything in that file is already here."; }
    catch (x) { $("#fileNote").textContent = x.message || "That file couldn't be restored."; }
    e.target.value = "";
  });
  main.addEventListener("submit", async e => {
    e.preventDefault(); const b = $("button", e.target), note = t => { const n = $("#loginNote"); if (n) n.textContent = t; };
    b.disabled = true; note(mode === "reset" ? "Sending" : "Opening your year");
    try {
      if (mode === "reset") { await site.forgot($("#email").value); note("If that email has a login, the link is on its way. Check spam too."); }
      else { await site[mode === "up" ? "create" : "login"]($("#email").value, $("#password").value); asked = false; mode = "in"; render(); }
    } catch (x) { note(x instanceof TypeError ? "No connection right now. Try again in a moment." : x.message); }
    b.disabled = false;
  });

  /* ---------- draw ---------- */
  function route() { const [a, b] = location.hash.slice(1).split("-"); return [a, b]; }
  let shown = "";
  function render() {
    const [a, b] = route(), v = gate() ? "login" : TRACKERS[a] ? a : a === "friends" || a === "trackers" || (site && a === "data") ? a : "home", y = scrollY, same = shown === location.hash;
    lastSig = sig(); shown = location.hash;
    main.innerHTML = v === "login" ? viewLogin() : v === "home" ? viewHome() : v === "data" ? viewData() : v === "trackers" ? viewTrackers() : v === "friends" ? viewCal(b) : viewTracker(v, b);
    main.dataset.view = v; document.body.classList.toggle("out", v === "login");
    $("#nav").innerHTML = [["home", "Today"], ["friends", "Friends calendar"], ...Object.keys(TRACKERS).map(k => [k, TRACKERS[k].name]), ...(site ? [["data", "Save and print"]] : [])].map(([k, n]) => `<a href="#${k}" ${k === v ? 'aria-current="page"' : ""}>${n}</a>`).join("");
    const at = TRACKERS[v] ? "trackers" : v;
    $("#where").textContent = TRACKERS[v]?.name || { friends: "Friends calendar", data: "Save and print", trackers: "Trackers" }[v] || "My sitcom year";
    $("#bar").innerHTML = [["home", "Today", "M5 12.500l4.500 4.500L19 7"], ["friends", "Calendar", "M4 6h16v14H4zM4 11h16M8.500 3v5M15.500 3v5"], ["trackers", "Trackers", "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"], ...(site ? [["data", "Save", "M12 4v11M7 10.500l5 5 5-5M4 20h16"]] : [])]
      .map(([k, n, p]) => `<a href="#${k}" ${k === at ? 'aria-current="page"' : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg>${n}</a>`).join("");
    for (const c of $$("[aria-current]")) { const p = c.parentElement; p.scrollLeft = c.offsetLeft - p.offsetLeft - p.clientWidth / 2 + c.offsetWidth / 2; }
    if (dead) $$("#main input:not(#q),#main textarea").forEach(e => e.readOnly = true);
    if (dead) $$("#main [data-t],#main [data-m],#main [data-begin],#main [data-copy],#main [data-ask]").forEach(e => e.disabled = true);
    sync();
    const g = $(".grid"); if (g) { const k = v, n = now(k), b = $(`thead [data-day="${n}"]`, g); if (b) g.parentElement.scrollLeft = b.parentElement.offsetLeft + b.parentElement.offsetWidth * 1.5 - g.parentElement.clientWidth; }
    const s = $("#chart"); ro.disconnect(); if (s) ro.observe(s);
    scrollTo(0, same ? y : 0);
  }
  function sync() {
    for (const e of $$("[data-t]")) { const on = String(!!read(e.dataset.t)); if (e.getAttribute("aria-pressed") !== on) e.setAttribute("aria-pressed", on); }
    for (const e of $$("[data-m]")) e.setAttribute("aria-pressed", String(read(e.dataset.m) === +e.dataset.v));
    for (const e of $$("[data-f]")) { const v = read(e.dataset.f) ?? ""; if (e !== document.activeElement && e.value !== v) e.value = v; }
    for (const e of $$("[data-c]")) { const [f, ...a] = e.dataset.c.split("|"), h = CALC[f](...a); if (e._h !== h) { e._h = h; e.innerHTML = h; } }
    for (const e of $$("#main .c[data-d]")) { e.classList.toggle("has", !!$("textarea", e).value.trim()); e.classList.toggle("sel", +e.dataset.d === pickDay); }
    const g = $(".grid"); if (g) marks(g, main.dataset.view);
    chart();
  }
  function marks(g, k) {
      for (const e of $$("[data-s]", g)) e.textContent = +e.dataset.s <= now(k) ? score(k, +e.dataset.s) : "";
      for (const e of $$("[data-mood]", g)) { const m = +day(k, e.dataset.mood).m || 0; if (e._m !== m) { e._m = m; e.innerHTML = m >= 1 && m <= 5 ? `<img src="img/${k}-mood${m}.jpg" width="160" height="160" alt="${TRACKERS[k].moods[m - 1]}">` : ""; } }
  }
  function chart(s = $("#chart")) {
    if (!s) return;
    const { k } = s.dataset, a = +s.dataset.a, b = +s.dataset.b, W = s.clientWidth, H = s.clientHeight, max = habits(k).length || 1; if (!W) return;
    const x = n => 26 + (n - a) / (b - a) * (W - 40), y = v => H - 24 - v / max * (H - 40), pts = [];
    for (let n = a; n <= Math.min(b, now(k)); n++) pts.push([x(n), y(score(k, n))]);
    s.innerHTML = [0, max / 2, max].map(v => `<line x1="26" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}"/>${v === max / 2 ? "" : `<text x="16" y="${y(v) + 4}" text-anchor="end">${v}</text>`}`).join("")
      + `<text x="${x(a)}" y="${H - 4}" text-anchor="middle">${a}</text><text x="${x(b)}" y="${H - 4}" text-anchor="middle">${b}</text>`
      + `<polyline points="${pts.map(p => p.join()).join(" ")}"/>` + pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="4"/>`).join("");
  }
  const ro = new ResizeObserver(() => chart());

  /* ---------- events ---------- */
  main.addEventListener("click", async e => {
    const b = e.target.closest("button"); if (!b || b.disabled) return; const d = b.dataset, k = main.dataset.view;
    if (d.print) return print(b);
    if (d.act) return act(d.act, b);
    if (d.t) write(d.t, !read(d.t), 250);
    else if (d.m) write(d.m, read(d.m) === +d.v ? 0 : +d.v, 250);
    else if (d.day) { picked[k] = +d.day; $("#day").innerHTML = dayCard(k, picked[k]); sync(); }
    else if (d.pick) { pickDay = +d.pick; $("#pick").innerHTML = pickBox(); sync(); const t = $("#pick textarea"); t.value ? $("#pick").scrollIntoView({ block: "center" }) : t.focus(); }
    else if (d.begin) { write(`${k}|setup|start`, iso(today())); if (habits(k).length) location.hash = `${k}-c0`; else { status("Add at least one habit"); $(`#${k}-h0n`).focus(); } }
    else if (d.copy) { write(`${k}|setup|h`, JSON.parse(JSON.stringify(setup(d.copy).h))); render(); }
    else if (d.ask) b.nextElementSibling.hidden = false;
    else if ("keep" in d) b.parentElement.hidden = true;
    else if (d.wipe) {
      b.disabled = true; status("Clearing");
      try {
        for (const id of [...had[k]].filter(x => x !== "setup")) { dirty.delete(k + "|" + id); await db.doc(`${base}/${k}/${id}`).delete(); had[k].delete(id); const o = { ...S[k] }; delete o[id]; S[k] = o; }
        settle(); render();
      } catch { status("Some items were not cleared. Try again", true); b.disabled = false; }
    }
  });
  main.addEventListener("input", e => {
    if (e.target.id === "q") return sync();
    if (e.target.dataset.f && !dead) write(e.target.dataset.f, e.target.value, 700);
  });
  main.addEventListener("focusout", e => { if (e.target.dataset?.f) flush(); });
  addEventListener("hashchange", () => { flush(); render(); });
  addEventListener("pagehide", flush);
  const fresh = () => { if (document.hidden) return flush(); if (sig() !== lastSig && !document.activeElement?.closest("#main textarea,#main input")) render(); };
  document.addEventListener("visibilitychange", fresh); setInterval(fresh, 60000);
  connect();
}
