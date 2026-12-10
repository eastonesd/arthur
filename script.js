/* A.R.T.H.U.R. personal dashboard */
(() => {
  "use strict";
  const CFG = Object.assign({ googleClientId: "", calendarId: "primary", routines: [] }, window.JARVIS_CONFIG || {});
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = (n) => String(n).padStart(2, "0");
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const money = (n) => Math.round(n).toLocaleString("zh-TW");
  const num = (s) => { const v = parseFloat(String(s).replace(/[,\s，]/g, "")); return Number.isFinite(v) ? v : NaN; };
  const store = {
    get(k, fallback = null) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  };
  const KEYS = { clients: "jarvis.clients", book: "jarvis.book", people: "jarvis.people", ledger: "jarvis.ledger", agenda: "jarvis.agenda", todos: "jarvis.todos", gcal: "jarvis.gcal", routines: "jarvis.routines", tomb: "jarvis.tomb" };
  const SYNCED = ["people", "ledger", "agenda", "todos", "gcal", "routines", "tomb"];    // 會同步到 Supabase 的資料
  const state = {
    events: null, mail: null, fx: null,
    clients: store.get(KEYS.clients),               // imported from 東石家族辦公室
    book: store.get(KEYS.book),                     // policy stats from 東石家族辦公室
    people: store.get(KEYS.people, []),             // typed in by hand
    ledger: store.get(KEYS.ledger, null),           // { items:[], fixed:[] }
    agenda: store.get(KEYS.agenda, []),             // 手動登打的行程
    todos: store.get(KEYS.todos, []),               // 待辦
    gcal: store.get(KEYS.gcal, null),               // 今天的 Google 日曆（給 Discord 早安簡報用）
    routines: store.get(KEYS.routines, null),       // 生活提醒（以 config.js 為準，同步給後端推播）
    tomb: store.get(KEYS.tomb, {}),                 // 已刪除項目的 id → 刪除時間（合併同步時才知道哪些是真的刪掉）
    cloudClients: null, cloudPolicies: null,        // 從東石家族辦公室（Supabase）讀到的客戶
  };
  // 本機儲存 + 排程上傳雲端
  function persist() {
    SYNCED.forEach((k) => store.set(KEYS[k], state[k]));
    cloud.schedulePush();
  }
  // 每筆資料帶修改時間 u；刪除時留下墓碑，同步時才不會被別台裝置的舊資料「救回來」
  const stamp = (o) => ({ ...o, u: Date.now() });
  // 原地修改的那筆要更新修改時間，否則同步時雲端的舊版（同一個時間）會蓋回來
  const touch = (o) => { o.u = Date.now(); return o; };
  const bury = (...ids) => { ids.forEach((id) => { if (id) state.tomb[id] = Date.now(); }); };

  /* ---------- clock ---------- */
  const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
  function tick() {
    const d = new Date();
    $("time").textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    $("date").textContent = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}（${WEEK[d.getDay()]}）`;
  }
  tick(); setInterval(tick, 10000);

  /* ---------- starfield ---------- */
  (function stars() {
    const cv = $("stars"), ctx = cv.getContext("2d");
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let W, H, pts = [];
    function size() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      pts = Array.from({ length: Math.round(W * H / 5000) }, () => ({ x: Math.random() * W, y: Math.random() * H, r: Math.random() * 1.2 + .2, p: Math.random() * 6.28, g: Math.random() < .15 }));
    }
    function draw(t) {
      ctx.clearRect(0, 0, W, H);
      const neb = ctx.createRadialGradient(W * .85, H * .1, 0, W * .85, H * .1, W * .5);
      neb.addColorStop(0, "rgba(40,90,170,.18)"); neb.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = neb; ctx.fillRect(0, 0, W, H);
      const neb2 = ctx.createRadialGradient(W * .12, H * .95, 0, W * .12, H * .95, W * .4);
      neb2.addColorStop(0, "rgba(200,130,40,.12)"); neb2.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = neb2; ctx.fillRect(0, 0, W, H);
      for (const s of pts) {
        const a = .35 + .5 * Math.abs(Math.sin(t / 1600 + s.p));
        ctx.fillStyle = s.g ? `rgba(255,200,120,${a})` : `rgba(200,225,255,${a})`;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.fill();
      }
      if (!reduce) requestAnimationFrame(draw);
    }
    size(); addEventListener("resize", size); requestAnimationFrame(draw);
  })();

  /* ---------- dialogs ---------- */
  document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));
  document.querySelectorAll("dialog").forEach((d) => d.addEventListener("click", (e) => { if (e.target === d) d.close(); }));
  const open = (id) => { const d = $(id); if (d.showModal) d.showModal(); else d.setAttribute("open", ""); };

  /* ---------- routines ---------- */
  // at＝事情的時間（顯示），time＝提醒推播的時間
  $("routines").innerHTML = CFG.routines.map((r) => `<span class="routine">${esc(r.label)} <b>${esc(r.at || r.time)}</b></span>`).join("");

  /* ---------- dates ---------- */
  function valid(y, mo, d) {
    const t = new Date(y, mo - 1, d);
    return t.getMonth() === mo - 1 && t.getDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  function normDate(s) {
    s = String(s || "").trim(); if (!s) return null;
    let m = /^(\d{2,4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})/.exec(s);
    if (!m && /^\d{7,8}$/.test(s)) m = [s, s.slice(0, s.length - 4), s.slice(-4, -2), s.slice(-2)];
    if (m) { let y = +m[1]; if (y < 200) y += 1911; return valid(y, +m[2], +m[3]); } // 民國年 → 西元
    m = /^(\d{1,2})[\/\-.月](\d{1,2})日?$/.exec(s);
    if (m) return valid(1904, +m[1], +m[2]);      // 不知道年份時記成 1904 年（閏年，2/29 也能存；不會撞到真實生日）
    return null;
  }
  function daysUntilBirthday(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ""); if (!m) return null;
    const t = new Date(); t.setHours(0, 0, 0, 0);
    let b = new Date(t.getFullYear(), +m[2] - 1, +m[3]);
    if (b < t) b = new Date(t.getFullYear() + 1, +m[2] - 1, +m[3]);
    return Math.round((b - t) / 86400000);
  }
  const mdLabel = (iso) => iso.slice(0, 4) === "1904" ? `${+iso.slice(5, 7)}/${+iso.slice(8)}` : iso.replace(/-/g, "/");

  /* ---------- people (imported + typed in) ---------- */
  const SAMPLE_PEOPLE = (() => {
    const d = new Date(), md = (off) => { const x = new Date(d); x.setDate(x.getDate() + off); return `1985-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
    return [["林小姐", 0], ["張先生", 3], ["黃太太", 6], ["吳先生", 12], ["李小姐", 21], ["陳先生", 27]].map(([name, o]) => ({ name, birthday: md(o), group: "客戶" }));
  })();
  const clientSource = () => state.cloudClients || state.clients || [];
  const hasPeopleData = () => clientSource().length > 0 || state.people.length > 0;
  function everyone() {
    if (!hasPeopleData()) return SAMPLE_PEOPLE;
    // 生日簿裡已有的人，以生日簿的分類為準（例如東石家族辦公室裡的下屬歸為朋友）
    const own = new Set(state.people.map((p) => p.name));
    return [...clientSource().filter((c) => !own.has(c.name)).map((c) => ({ ...c, group: "客戶" })), ...state.people];
  }
  const todaysBirthdays = () => everyone().filter((c) => daysUntilBirthday(c.birthday) === 0);

  function renderPeople() {
    const list = everyone(), live = hasPeopleData();
    const within = (n) => list.filter((c) => { const d = daysUntilBirthday(c.birthday); return d !== null && d <= n; })
      .sort((a, b) => daysUntilBirthday(a.birthday) - daysUntilBirthday(b.birthday));
    const today = within(0), week = within(7), month = within(30);
    const names = (arr) => arr.slice(0, 2).map((c) => c.name).join("、") + (arr.length > 2 ? "…" : "");
    const rows = [["今日生日", today], ["7 天內生日", week], ["30 天內生日", month]]
      .map(([k, arr]) => `<li><span class="k">${k}${arr.length ? `<small>${esc(names(arr))}</small>` : ""}</span><span class="v">${arr.length}</span></li>`);
    rows.push(`<li><span class="k">生日簿人數</span><span class="v">${list.length}</span></li>`);
    const policies = state.cloudPolicies ?? state.book?.policies;
    if (policies != null) rows.push(`<li><span class="k">有效保單<small>東石家辦</small></span><span class="v">${policies}</span></li>`);
    $("clientStats").innerHTML = rows.join("");
    const tag = $("clientTag");
    tag.textContent = state.cloudClients ? "東石家辦" : live ? "已登錄" : "範例"; tag.classList.toggle("live", live);
    state.bdayWeek = week.length;
    drawRadar(list);
    renderAgenda();
    renderPeopleDialog();
  }
  function drawRadar(list) {
    const cv = $("radar"), S = cv.clientWidth || 150, ctx = cv.getContext("2d"), dpr = Math.min(devicePixelRatio || 1, 2);
    cv.width = S * dpr; cv.height = S * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = S / 2, R = S / 2 - 6;
    ctx.clearRect(0, 0, S, S);
    ctx.strokeStyle = "rgba(61,139,255,0.476)"; ctx.lineWidth = 1;
    [1, .66, .33].forEach((f) => { ctx.beginPath(); ctx.arc(c, c, R * f, 0, 6.283); ctx.stroke(); });
    ctx.beginPath(); ctx.moveTo(c - R, c); ctx.lineTo(c + R, c); ctx.moveTo(c, c - R); ctx.lineTo(c, c + R); ctx.stroke();
    // distance from centre = days until birthday (0–30)
    list.forEach((p, i) => {
      const d = daysUntilBirthday(p.birthday); if (d === null || d > 30) return;
      const a = (i * 2.399) % 6.283, r = 8 + (R - 10) * d / 30, hot = d <= 7;
      ctx.fillStyle = hot ? "#ffc400" : "#4d9bff"; ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 8;
      ctx.beginPath(); ctx.arc(c + Math.cos(a) * r, c + Math.sin(a) * r, hot ? 4 : 3, 0, 6.283); ctx.fill(); ctx.shadowBlur = 0;
    });
    ctx.fillStyle = "#ffc400"; ctx.beginPath(); ctx.arc(c, c, 4, 0, 6.283); ctx.fill();
  }
  if (window.ResizeObserver) new ResizeObserver(() => drawRadar(everyone())).observe($("radar"));

  /* 生日簿 dialog */
  function renderPeopleDialog() {
    const ps = [...state.people].sort((a, b) => daysUntilBirthday(a.birthday) - daysUntilBirthday(b.birthday));
    $("peopleList").innerHTML = ps.length ? ps.map((p) => {
      const d = daysUntilBirthday(p.birthday);
      return `<li><span class="n">${esc(p.name)}<small>${esc(p.group)}</small></span><span class="m">${mdLabel(p.birthday)}${d === 0 ? "・今天" : `・${d} 天後`}</span><button class="del" type="button" data-del-person="${p.id}" aria-label="刪除 ${esc(p.name)}">刪除</button></li>`;
    }).join("") : `<li class="empty-note">還沒有手動登打的生日。</li>`;
    const n = (state.clients || []).length;
    $("importHint").textContent = state.cloudClients ? `已連線東石家族辦公室，客戶 ${state.cloudClients.length} 位` : n ? `已匯入東石家族辦公室客戶 ${n} 位` : "";
    $("clearImport").hidden = !n;
  }
  $("openPeople").addEventListener("click", () => { renderPeopleDialog(); open("dlgPeople"); $("pName").focus(); });
  $("personForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("pName").value.trim(), birthday = normDate($("pBday").value);
    if (!birthday) { $("pMsg").textContent = "生日格式看不懂，請用 1990-05-12、民國 79/05/12 或 05/12。"; return; }
    state.people.push(stamp({ id: uid(), name, birthday, group: $("pGroup").value }));
    persist();
    $("pMsg").textContent = ""; $("pName").value = ""; $("pBday").value = ""; $("pName").focus();
    renderPeople();
  });
  $("peopleList").addEventListener("click", (e) => {
    const id = e.target.dataset.delPerson; if (!id) return;
    state.people = state.people.filter((p) => p.id !== id); bury(id);
    persist(); renderPeople();
  });
  $("clearImport").addEventListener("click", () => {
    state.clients = null; state.book = null;
    store.set(KEYS.clients, null); store.set(KEYS.book, null); renderPeople();
  });

  /* 匯入：東石家族辦公室 clients.db（sql.js 讀 SQLite）或 CSV */
  function parseCSV(text) {
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === ",") { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim()));
  }
  function importCSV(text) {
    const rows = parseCSV(text.replace(/^\uFEFF/, ""));
    if (rows.length < 2) throw new Error("檔案裡沒有資料列");
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const find = (...keys) => head.findIndex((h) => keys.some((k) => h.includes(k)));
    const iName = find("姓名", "名字", "客戶", "name"), iBday = find("生日", "出生", "birth");
    if (iName < 0 || iBday < 0) throw new Error("找不到「姓名」或「生日」欄位");
    const out = rows.slice(1).map((r) => ({ name: (r[iName] || "").trim(), birthday: normDate(r[iBday]) })).filter((c) => c.name && c.birthday);
    if (!out.length) throw new Error("生日欄位的日期格式無法辨識");
    return out;
  }
  const SQLJS = "https://cdn.jsdelivr.net/npm/sql.js@1.10.3/dist/";
  function loadSqlJs() {
    if (window.initSqlJs) return window.initSqlJs({ locateFile: (f) => SQLJS + f });
    return new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = SQLJS + "sql-wasm.js";
      s.onload = () => res(window.initSqlJs({ locateFile: (f) => SQLJS + f }));
      s.onerror = () => rej(new Error("無法載入 SQLite 讀取元件"));
      document.head.appendChild(s);
    });
  }
  async function importDb(buf) {
    const SQL = await loadSqlJs();
    const db = new SQL.Database(new Uint8Array(buf));
    try {
      const all = (sql) => { const r = db.exec(sql)[0]; return r ? r.values : []; };
      const tables = all("select name from sqlite_master where type='table'").map((r) => r[0]);
      if (!tables.includes("clients")) throw new Error("資料庫裡沒有 clients 資料表");
      const list = all("select name, birthday from clients").map(([name, b]) => ({ name: String(name || "").trim(), birthday: normDate(b) }))
        .filter((c) => c.name && c.birthday);
      let book = null;
      if (tables.includes("policies")) {
        book = { policies: 0, premium: {} };
        all("select coalesce(currency,'TWD'), count(*), coalesce(sum(total_premium),0) from policies where client_id in (select id from clients) group by 1")
          .forEach(([cur, n, sum]) => { book.policies += n; book.premium[cur] = sum; });
      }
      return { list, book };
    } finally { db.close(); }
  }
  $("importInput").addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const hint = $("importHint");
    hint.textContent = "匯入中…";
    try {
      const buf = await f.arrayBuffer();
      if (new TextDecoder("ascii").decode(buf.slice(0, 15)) === "SQLite format 3") {
        const { list, book } = await importDb(buf);
        if (!list.length) throw new Error("沒有可用的生日資料");
        state.clients = list; state.book = book;
      } else {
        let text = new TextDecoder("utf-8").decode(buf);
        if (text.includes("\uFFFD")) text = new TextDecoder("big5").decode(buf); // Excel 存成 Big5 的 CSV
        state.clients = importCSV(text); state.book = null;
      }
      store.set(KEYS.clients, state.clients); store.set(KEYS.book, state.book);
      renderPeople();
    } catch (err) { hint.textContent = `匯入失敗：${err.message}`; }
    e.target.value = "";
  });

  /* ---------- 今日指揮中心 ---------- */
  const SAMPLE_EVENTS = [
    { time: "10:30", title: "王先生 保單檢視" }, { time: "14:00", title: "拜訪 陳小姐" },
    { time: "17:30", title: "寄出解約文件" }, { time: "20:00", title: "整理客戶資料" },
  ];
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  function renderAgenda() {
    const live = Array.isArray(state.events);
    const manual = state.agenda.filter((a) => a.date === todayISO()).map((a) => ({ id: a.id, time: a.time || "全天", title: a.title, where: a.where }));
    const useSample = !live && state.agenda.length === 0;
    const events = [...(live ? state.events : useSample ? SAMPLE_EVENTS : []), ...manual]
      .sort((a, b) => (a.time === "全天" ? "" : a.time).localeCompare(b.time === "全天" ? "" : b.time));
    // 美國重要經濟數據（macro-data.js，台北時間）：今天的排進行程，按時間混在一起
    const macro = (window.ARTHUR_MACRO || []).filter((m) => m.date === todayISO())
      .map((m) => ({ time: m.time, title: m.title, where: "美國數據・影響隔天台股開盤", macro: true }));
    const timed = [...events, ...macro].sort((a, b) => (a.time === "全天" ? "" : a.time).localeCompare(b.time === "全天" ? "" : b.time));
    const items = [...todaysBirthdays().map((c) => ({ time: "全天", title: `${c.name} 生日`, bday: true })), ...timed];
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const mins = (t) => /^\d\d:\d\d$/.test(t) ? +t.slice(0, 2) * 60 + +t.slice(3) : -1;
    const nextIdx = items.findIndex((e) => mins(e.time) >= nowMin);
    const el = $("agenda");
    el.classList.toggle("has-items", items.length > 0);
    el.innerHTML = items.length ? items.map((e, i) => {
      const m = mins(e.time), cls = ["item", e.bday ? "bday" : "", e.macro ? "macro" : "", e.id ? "editable" : "", i === nextIdx ? "now" : "", m >= 0 && m < nowMin && i !== nextIdx ? "past" : ""].join(" ");
      return `<li class="${cls}"${e.id ? ` data-edit="${e.id}" title="點一下修改"` : ""}><span class="pin"></span><span class="t">${esc(e.time)}</span><span class="what">${esc(e.title)}${e.where ? `<small>${esc(e.where)}</small>` : ""}</span></li>`;
    }).join("") : `<li class="empty-note">今天沒有行程，先生可以喘口氣。</li>`;
    const tag = $("agendaTag");
    tag.textContent = live ? "Google 日曆" : useSample ? "範例" : "手動"; tag.classList.toggle("live", !useSample);
    state.agendaCount = events.length;
    renderSummary();
    renderTodoMini();
  }

  /* 行程登打 dialog：新增、修改、刪除 */
  let editingId = null;
  const mdShort = (iso) => { const [, m, d] = iso.split("-"); return `${+m}/${+d}`; };
  function renderAgendaDialog() {
    const t = todayISO();
    const list = state.agenda.filter((a) => a.date >= t).sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
    $("agendaList").innerHTML = list.length ? list.map((a) =>
      `<li class="${a.id === editingId ? "editing" : ""}"><span class="n">${esc(a.title)}${a.where ? `<small>${esc(a.where)}</small>` : ""}</span><span class="m">${a.date === t ? "今天" : mdShort(a.date)} ${a.time || "全天"}</span><span class="acts"><button class="edit" type="button" data-edit-agenda="${a.id}">修改</button><button class="del" type="button" data-del-agenda="${a.id}" aria-label="刪除 ${esc(a.title)}">刪除</button></span></li>`
    ).join("") : `<li class="empty-note">還沒有手動登打的行程。</li>`;
    renderTodoDialog();
  }
  function resetAgendaForm() {
    editingId = null;
    $("aDate").value = todayISO(); $("aTime").value = ""; $("aTitle").value = ""; $("aWhere").value = "";
    $("aSubmit").textContent = "新增"; $("aCancel").hidden = true;
  }
  function startEdit(id) {
    const a = state.agenda.find((x) => x.id === id); if (!a) return;
    editingId = id;
    $("aDate").value = a.date; $("aTime").value = a.time || ""; $("aTitle").value = a.title; $("aWhere").value = a.where || "";
    $("aSubmit").textContent = "儲存修改"; $("aCancel").hidden = false;
    renderAgendaDialog(); $("aTitle").focus();
  }
  function openAgendaDialog(editId) {
    resetAgendaForm(); renderAgendaDialog(); open("dlgAgenda");
    if (editId) startEdit(editId); else $("aTitle").focus();
  }
  $("openAgenda").addEventListener("click", () => openAgendaDialog());
  $("agenda").addEventListener("click", (e) => { const li = e.target.closest("[data-edit]"); if (li) openAgendaDialog(li.dataset.edit); });
  $("aCancel").addEventListener("click", () => { resetAgendaForm(); renderAgendaDialog(); });
  $("agendaForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const item = { date: $("aDate").value, time: $("aTime").value, title: $("aTitle").value.trim(), where: $("aWhere").value.trim() };
    if (editingId) state.agenda = state.agenda.map((a) => a.id === editingId ? stamp({ ...a, ...item }) : a);
    else state.agenda.push(stamp({ id: uid(), ...item }));
    const cutoff = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10); // 只留最近 30 天以後的
    bury(...state.agenda.filter((a) => a.date < cutoff).map((a) => a.id));
    state.agenda = state.agenda.filter((a) => a.date >= cutoff);
    persist(); resetAgendaForm(); renderAgenda(); renderAgendaDialog(); $("aTitle").focus();
  });
  // 抬頭顯示器（hud.html）的指令列：?add=agenda&date=&time=&title= → 加進行程，同步後回到抬頭顯示器
  setTimeout(() => {
    const q = new URLSearchParams(location.search);
    if (q.get("add") !== "agenda" || !q.get("title") || !/^\d{4}-\d{2}-\d{2}$/.test(q.get("date") || "")) return;
    state.agenda.push(stamp({ id: uid(), date: q.get("date"), time: /^\d\d:\d\d$/.test(q.get("time") || "") ? q.get("time") : "", title: q.get("title").slice(0, 80), where: "" }));
    persist(); renderAgenda();
    history.replaceState(null, "", location.pathname);
    if (q.get("from") === "hud") setTimeout(() => { location.replace("hud.html?added=1"); }, 4500);
  }, 0);
  $("agendaList").addEventListener("click", (e) => {
    const ed = e.target.dataset.editAgenda; if (ed) return startEdit(ed);
    const id = e.target.dataset.delAgenda; if (!id) return;
    state.agenda = state.agenda.filter((a) => a.id !== id); bury(id);
    if (editingId === id) resetAgendaForm();
    persist(); renderAgenda(); renderAgendaDialog();
  });

  /* 待辦 */
  const openTodoList = () => state.todos.filter((t) => !t.done).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  function renderTodoMini() {
    const t = todayISO();
    $("todoMini").innerHTML = openTodoList().slice(0, 5).map((x) =>
      `<li><input type="checkbox" class="chk" data-done="${x.id}" aria-label="完成 ${esc(x.title)}"><span class="n">${esc(x.title)}</span><span class="due${x.due && x.due < t ? " late" : ""}">${x.due ? (x.due === t ? "今天" : mdShort(x.due)) : ""}</span></li>`).join("");
  }
  function renderTodoDialog() {
    const t = todayISO();
    const list = [...openTodoList(), ...state.todos.filter((x) => x.done)];
    $("todoList").innerHTML = list.length ? list.map((x) =>
      `<li class="todo${x.done ? " done" : ""}"><input type="checkbox" class="chk" data-done="${x.id}" ${x.done ? "checked" : ""} aria-label="完成 ${esc(x.title)}"><span class="n">${esc(x.title)}</span><span class="m">${x.due ? (x.due === t ? "今天" : mdShort(x.due)) : ""}</span><button class="del" type="button" data-del-todo="${x.id}" aria-label="刪除 ${esc(x.title)}">刪除</button></li>`
    ).join("") : `<li class="empty-note">沒有待辦事項。</li>`;
  }
  function toggleTodo(id) {
    state.todos = state.todos.map((x) => x.id === id ? stamp({ ...x, done: !x.done, doneAt: !x.done ? new Date().toISOString() : undefined }) : x);
    // 完成超過 7 天的自動清掉
    const old = (x) => x.done && x.doneAt && Date.now() - new Date(x.doneAt) >= 7 * 86400000;
    bury(...state.todos.filter(old).map((x) => x.id));
    state.todos = state.todos.filter((x) => !old(x));
    persist(); renderTodoMini(); renderTodoDialog();
  }
  $("todoForm").addEventListener("submit", (e) => {
    e.preventDefault();
    state.todos.push(stamp({ id: uid(), title: $("tTitle").value.trim(), due: $("tDue").value || "", done: false }));
    persist(); renderTodoMini(); renderTodoDialog();
    $("tTitle").value = ""; $("tDue").value = ""; $("tTitle").focus();
  });
  $("todoList").addEventListener("click", (e) => {
    if (e.target.dataset.done) return toggleTodo(e.target.dataset.done);
    const id = e.target.dataset.delTodo; if (!id) return;
    state.todos = state.todos.filter((x) => x.id !== id); bury(id);
    persist(); renderTodoMini(); renderTodoDialog();
  });
  $("todoMini").addEventListener("change", (e) => { if (e.target.dataset.done) toggleTodo(e.target.dataset.done); });

  /* ---------- 客戶服務（東石家族辦公室，唯讀） ----------
     續保：產險迄日在 60 天內（已過期 14 天內也列）
     健診：上次健診日滿一年前 30 天起提醒；沒登錄健診日的只計數
     活化：壽險類（不含醫療、失能、長照等）繳費期滿已超過兩年才列（主人 115/12/03；躉繳、解約、失效不列；還掛著有效附約的不列，115/12/04）
           要被同人列「活化」；要被不同人另列「活化待釐清」，排在後面（115/12/04）
     同意書：未成年客戶滿 18 歲前 30 天起（滿 18 歲後追 60 天），成年後還沒由本人重簽個資同意書；沒上傳同意書的只計數 */
  const SVC = { renew: "續保", check: "健診", paid: "活化", paid2: "活化待釐清", consent: "同意書", tax: "繳稅" };
  // 繳稅：依資產負債（房屋、土地、車輛）列出開徵前 7 天到截止日之間要繳的客戶；綜所稅只列一則總提醒
  const TAXES = [
    { name: "使用牌照稅", from: [4, 1], to: [4, 30], cats: ["vehicle"] },
    { name: "綜所稅申報", from: [5, 1], to: [5, 31], cats: null },
    { name: "房屋稅", from: [5, 1], to: [5, 31], cats: ["house"] },
    { name: "汽車燃料費", from: [7, 1], to: [7, 31], cats: ["vehicle"] },
    { name: "地價稅", from: [11, 1], to: [11, 30], cats: ["house", "land"] },
  ];
  const dayOf = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return y ? new Date(y, m - 1, d) : null; };
  const addYears = (dt, n) => { const t = new Date(dt.getFullYear() + n, dt.getMonth(), dt.getDate()); if (t.getMonth() !== dt.getMonth()) t.setDate(0); return t; };
  const daysTo = (dt) => { const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((dt - t) / 86400000); };
  const mdy = (dt) => `${dt.getMonth() + 1}/${pad(dt.getDate())}`;
  // 健診窗口：生日月的前一個月（1 號到月底）；這一輪窗口前 10 個月內做過就算完成
  function checkupWindow(birthday, lastCheckup) {
    const b = birthday ? dayOf(birthday) : null, last = lastCheckup ? dayOf(lastCheckup) : null, t = new Date(); t.setHours(0, 0, 0, 0);
    if (b && !isNaN(b)) {
      const mk = (y) => { const s = new Date(y, b.getMonth() - 1, 1); return { start: s, end: new Date(s.getFullYear(), s.getMonth() + 1, 0) }; };
      let w = mk(t.getFullYear());
      if (daysTo(w.end) < -31) w = mk(t.getFullYear() + 1);                 // 這輪已過一個月以上，看下一輪
      const from = new Date(w.start); from.setMonth(from.getMonth() - 10);
      const next = new Date(t.getFullYear(), b.getMonth(), b.getDate()); if (next < t) next.setFullYear(next.getFullYear() + 1);
      const jump = new Date(next); jump.setMonth(jump.getMonth() - 6); if (jump < t) jump.setFullYear(jump.getFullYear() + 1);   // 保險年齡：過生日半年加一歲
      return { ...w, done: !!last && last >= from, byBirthday: true, bMonth: b.getMonth() + 1, ageJump: daysTo(jump) <= 60 ? jump : null };
    }
    if (!last) return null;
    const due = addYears(last, 1); return { start: due, end: due, done: false, byBirthday: false };
  }
  function buildSvc(clients, pcs, consents, assets) {
    const items = [], byId = new Map(clients.map((c) => [String(c.id || "").toUpperCase(), c]));
    for (const p of pcs) {
      const d = p.data || {};
      const ends = [...new Set([d.policy_end_date, d.compulsory_end_date, d.voluntary_end_date].filter(Boolean).map((x) => String(x).slice(0, 10)))];
      for (const e of ends) {
        const dt = dayOf(e), n = dt ? daysTo(dt) : null;
        // 產險續保（主人 115/12/09）：到期前 3 個月關心、1 個月報價、2 週催辦
        if (n == null || n > 90 || n < -14) continue;
        const stage = n < 0 ? "已過期，強制險不能斷" : n <= 14 ? "催辦" : n <= 30 ? "報價、確認方案" : "先關心續保意願";
        items.push({ kind: "renew", n, name: d.insured_name || "（未填姓名）", when: n < 0 ? `已過期 ${-n} 天` : n === 0 ? "今天到期" : `${mdy(dt)} 到期`,
          what: `${d.plate_number || d.category || "產險"}・${stage}` });
      }
    }
    const noCheck = [];
    for (const c of clients) {
      const life = (c.policies || []).filter((p) => p && p.life);
      if (!life.length) continue;
      // 保單健診（主人 115/12/09）：每年在「生日月的前一個月」做；沒填生日的才照上次健診滿一年
      const cw = checkupWindow(c.birthday, c.last_checkup);
      if (!cw) { if (!c.last_checkup) noCheck.push(c.name); }
      else {
        const n = daysTo(cw.start), last = c.last_checkup ? `上次 ${c.last_checkup.slice(0, 4) - 1911}/${+c.last_checkup.slice(5, 7)}/${+c.last_checkup.slice(8, 10)}` : "還沒做過";
        if (!cw.done && n <= 30 && daysTo(cw.end) >= -31) items.push({ kind: "check", n, name: c.name,
          when: n > 0 ? `${cw.start.getMonth() + 1} 月是健診月` : daysTo(cw.end) >= 0 ? `本月健診（${mdy(cw.end)} 前）` : `逾期 ${-daysTo(cw.end)} 天`,
          what: `${cw.byBirthday ? `生日 ${cw.bMonth} 月・` : ""}${last}・${life.length} 張壽險${cw.ageJump ? `・保險年齡 ${mdy(cw.ageJump)} 跳歲` : ""}` });
      }
      for (const p of life) {
        const L = p.life, M = L.main || {}, term = String(M.term || "");
        if (["解約", "失效", "躉繳"].includes(L.status) || /躉/.test(term) || !L.effective_date) continue;
        // 只看有保價金、能活化的壽險類（壽險、利變、分紅、還本、小額終老、投資型）；醫療、失能、長照、重大傷病、意外、防癌不列
        const cat = String(M.cat1 || "");
        if (cat ? !/壽|利變|分紅|還本|終老|投資/.test(cat) : !/壽險/.test(M.name || "")) continue;
        let end = null;
        const yrs = term.match(/(\d+)\s*年/), age = term.match(/(\d+)\s*歲/);
        if (yrs) end = addYears(dayOf(L.effective_date), +yrs[1]);
        else if (age) { const ins = byId.get(String(L.insured_id || "").toUpperCase()); if (ins?.birthday) end = addYears(dayOf(ins.birthday), +age[1]); }
        if (!end) continue;
        const n = daysTo(end);
        if (n > -730) continue;                       // 期滿未滿兩年不列
        // 還掛著有效附約的不列：活化會動到主約，附約保障可能跟著沒了（主人 115/12/04）
        // 附約保障期已過的不算；算不出保障到期日的一律當作還有效
        const riderLive = (L.riders || []).some((r) => {
          const cov = String(r.coverage || r.term || ""), base = dayOf(r.effective_date || L.effective_date);
          const ry = cov.match(/(\d+)\s*年/), ra = cov.match(/(\d+)\s*歲/);
          let rEnd = null;
          if (ry && base) rEnd = addYears(base, +ry[1]);
          else if (ra) { const ins = byId.get(String(r.insured_id || L.insured_id || "").toUpperCase()); if (ins?.birthday) rEnd = addYears(dayOf(ins.birthday), +ra[1]); }
          return !rEnd || daysTo(rEnd) >= 0;
        });
        if (riderLive) continue;
        const yrsAgo = Math.floor(-n / 365);
        // 要被同人：本人想動就能動；要被不同人：先釐清保單實際歸屬、這筆錢能不能動、要不要變更要保人（主人 115/12/04）
        const aId = String(L.applicant_id || "").toUpperCase(), iId = String(L.insured_id || "").toUpperCase();
        const split = aId && iId ? aId !== iId : !!(L.applicant_name && L.insured_name && L.applicant_name.trim() !== L.insured_name.trim());
        const prod = `${M.company ? M.company + " " : ""}${M.name || p.main_name || "壽險"}（繳費 ${term}）`;
        items.push({ kind: split ? "paid2" : "paid", n, name: L.insured_name || c.name, when: `已期滿 ${yrsAgo} 年${end.getFullYear() - 1911 > 0 ? `（${end.getFullYear() - 1911}/${mdy(end)}）` : ""}`,
          what: split ? `要保人 ${L.applicant_name || "（未填）"}・${prod}｜先釐清歸屬、能否動用、是否變更要保人` : prod });
      }
    }
    // 個資同意書：consents = null 表示讀不到（不顯示），[] 表示一份都沒有
    const noConsent = [];
    if (consents) {
      const signed = new Map();
      for (const k of consents) { const day = new Date(Date.parse(k.created_at) + 8 * 3600000).toISOString().slice(0, 10); signed.set(k.client_id, [...(signed.get(k.client_id) || []), day]); }
      for (const c of clients) {
        if (!signed.has(c.id)) noConsent.push(c.name);
        const b = dayOf(c.birthday);
        if (!b) continue;
        const d18 = addYears(b, 18), n = daysTo(d18);
        if (n > 30 || n < -60) continue;
        const iso18 = `${d18.getFullYear()}-${pad(d18.getMonth() + 1)}-${pad(d18.getDate())}`;
        if ((signed.get(c.id) || []).some((d) => d >= iso18)) continue;
        items.push({ kind: "consent", n, name: c.name, when: n < 0 ? `已滿 18 歲 ${-n} 天` : n === 0 ? "今天滿 18 歲" : `${mdy(d18)} 滿 18 歲`,
          what: signed.has(c.id) ? "成年後請本人重簽個資同意書" : "成年後請本人簽署個資同意書" });
      }
    }
    if (assets) {
      const y = new Date().getFullYear(), nameOf = new Map(clients.map((c) => [c.id, c.name]));
      for (const t of TAXES) {
        const start = new Date(y, t.from[0] - 1, t.from[1]), end = new Date(y, t.to[0] - 1, t.to[1]);
        const n0 = daysTo(start), n = daysTo(end);
        if (n0 > 7 || n < 0) continue;
        const when = n0 > 0 ? `${mdy(start)} 開徵` : n === 0 ? "今天截止" : `${mdy(end)} 截止`;
        if (!t.cats) { items.push({ kind: "tax", n, name: t.name, when, what: "提醒所有客戶申報；保險費、醫療費單據可列舉扣除" }); continue; }
        const by = new Map();
        for (const a of assets) if (t.cats.includes(a.category) && a.status !== "archived") by.set(a.client_id, [...(by.get(a.client_id) || []), a.name].filter(Boolean));
        for (const [cid, names] of by) items.push({ kind: "tax", n, name: nameOf.get(cid) || cid, when, what: `${t.name}${names.length ? `（${names.join("、")}）` : ""}` });
      }
    }
    const order = { renew: 0, tax: 1, check: 2, consent: 3, paid: 4, paid2: 5 };
    items.sort((a, b) => order[a.kind] - order[b.kind] || a.n - b.n);
    return { items, noCheck, noConsent };
  }
  function renderSvc() {
    const s = state.svc, live = !!s;
    if (s) { const c = (k) => s.items.filter((x) => k.includes(x.kind)).length;   // 給抬頭顯示器（hud.html）讀的摘要
      store.set("jarvis.svcSummary", { renew: c(["renew"]), check: c(["check"]), paid: c(["paid", "paid2"]), tax: c(["tax"]), consent: c(["consent"]), at: Date.now() });
      // 給亞瑟對話用（主人 115/12/08）：同一份提醒存一份到雲端，只有本人看得到
      // user／sb 在 cloud 裡面，這裡要從 cloud 拿（115/12/10 修：原本直接寫 user 會讓整格客戶服務當掉、一直顯示未登入）
      try { const sb = cloud.sb, user = cloud.user;
        if (sb && user && !renderSvc.saved) { renderSvc.saved = true; sb.from("arthur_svc").upsert({ owner: user.id, at: new Date().toISOString(),
          items: s.items.slice(0, 80).map((x) => ({ kind: x.kind, n: x.n, name: x.name, when: x.when, what: x.what })) }).then(() => {}, () => {}); } } catch (e) { /* cloud 尚未就緒 */ } }
    const total = s ? s.items.length : null;
    $("mailCount").textContent = total ?? "–";
    $("mailRing").style.strokeDashoffset = 264 - 264 * Math.min(total || 0, 20) / 20;
    $("mailList").innerHTML = !s ? `<li class="empty-note">登入後顯示東石家族辦公室的續保、健診、個資同意書與繳費期滿提醒。</li>`
      : (s.items.length ? s.items.map((x) =>
        `<li><span class="dot k-${x.kind}${x.n < 0 ? " late" : ""}"></span><span class="from"><em class="acct">${SVC[x.kind]}</em>${esc(x.name)}</span><span class="when">${esc(x.when)}</span><span class="subj">${esc(x.what)}</span></li>`
      ).join("") : `<li class="empty-note">目前沒有要處理的續保、繳稅、健診或繳費期滿。</li>`)
        + (s.noCheck.length ? `<li class="svc-note">尚未登錄上次健診日（${s.noCheck.length} 位）：${s.noCheck.map(esc).join("、")}</li>` : "")
        + (s.noConsent && s.noConsent.length ? `<li class="svc-note">尚未上傳個資同意書（${s.noConsent.length} 位）：${s.noConsent.map(esc).join("、")}</li>` : "");
    const tag = $("mailTag");
    tag.textContent = live ? "家族辦公室" : "未登入"; tag.classList.toggle("live", live);
    state.svcCount = total;
    renderSummary();
  }

  // 下一個還沒公布的美國重要數據（7 天內才顯示）
  function nextMacroHtml() {
    const now = Date.now(), wk = ["日", "一", "二", "三", "四", "五", "六"];
    const m = (window.ARTHUR_MACRO || []).find((x) => Date.parse(x.iso) > now);
    if (!m || Date.parse(m.iso) - now > 7 * 864e5) return "";
    const d = new Date(m.iso), today = m.date === todayISO();
    const when = today ? `今天 ${m.time}` : `${d.getMonth() + 1}/${d.getDate()}（${wk[d.getDay()]}）${m.time}`;
    return `・<span class="macro-next" title="${esc(m.title)}">🇺🇸 ${esc(when)} ${esc(m.title.replace(/^美國 ?/, ""))}</span>`;
  }

  function renderSummary() {
    if ($("grid").dataset.mode === "proj" && typeof projects !== "undefined" && projects) { $("summary").innerHTML = projects.summaryHtml(); return; }
    $("summary").innerHTML = `今日 <b>${state.agendaCount ?? "–"}</b> 個行程・<b>${state.bdayWeek ?? "–"}</b> 位生日將至・<b>${state.svcCount ?? "–"}</b> 件客戶待辦` + nextMacroHtml();
  }

  /* ---------- 金流 / 帳務 ---------- */
  const SAMPLE_LEDGER = {
    items: [
      { id: "s1", kind: "asset", name: "活存", amount: 320000, cur: "TWD" },
      { id: "s2", kind: "asset", name: "美元定存", amount: 10000, cur: "USD" },
      { id: "s3", kind: "debt", name: "信用貸款", amount: 180000, cur: "TWD" },
    ],
    fixed: [
      { id: "f1", dir: "in", name: "薪水", day: 10, amount: 52000 },
      { id: "f2", dir: "out", name: "房租", day: 5, amount: 15000 },
      { id: "f3", dir: "out", name: "信用卡", day: 12, amount: 12000 },
      { id: "f4", dir: "out", name: "APP 訂閱", day: 6, amount: 1290 },
    ],
  };
  const ledger = () => state.ledger || SAMPLE_LEDGER;
  const toTWD = (amt, cur) => cur === "USD" ? amt * (state.fx || 32) : amt;
  function nextDate(day) {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    const at = (y, m) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()));
    let d = at(t.getFullYear(), t.getMonth());
    if (d < t) d = at(t.getFullYear(), t.getMonth() + 1);
    return { date: d, left: Math.round((d - t) / 86400000) };
  }
  function renderMoney() {
    const L = ledger(), live = !!state.ledger;
    const assets = L.items.filter((i) => i.kind === "asset").reduce((s, i) => s + toTWD(i.amount, i.cur), 0);
    const debts = L.items.filter((i) => i.kind === "debt").reduce((s, i) => s + toTWD(i.amount, i.cur), 0);
    const hasUSD = L.items.some((i) => i.cur === "USD");
    const show = nwVisible();
    $("nwToggle").setAttribute("aria-checked", String(show));
    $("nwToggle").setAttribute("aria-label", show ? "隱藏淨資產" : "顯示淨資產");
    $("nw").textContent = !L.items.length ? "–" : show ? `NT$ ${money(assets - debts)}` : "＊＊＊＊＊";
    $("nwSub").textContent = !L.items.length ? "尚未登打資產負債" : show ? `資產 ${money(assets)}・負債 ${money(debts)}${hasUSD && !state.fx ? "・美元以 32 估算" : ""}` : "已隱藏";
    const out = L.fixed.filter((f) => f.dir === "out").reduce((s, f) => s + f.amount, 0);
    const inc = L.fixed.filter((f) => f.dir === "in").reduce((s, f) => s + f.amount, 0);
    $("mOut").textContent = money(out); $("mIn").textContent = money(inc);
    const due = L.fixed.map((f) => ({ ...f, ...nextDate(f.day) })).sort((a, b) => a.left - b.left);
    $("due").innerHTML = due.length ? due.map((f) => {
      const when = f.left === 0 ? "今天" : f.left === 1 ? "明天" : `${f.left} 天後`;
      return `<li><span class="d">${f.date.getMonth() + 1}/${pad(f.date.getDate())}</span><span class="n">${esc(f.name)}<small>${when}</small></span><span class="a ${f.dir}">${f.dir === "out" ? "−" : "+"}${money(f.amount)}</span></li>`;
    }).join("") : `<li class="empty-note">還沒有每月固定收支，按「登打」新增。</li>`;
    const tag = $("moneyTag");
    tag.textContent = live ? "已登打" : "範例"; tag.classList.toggle("live", live);
    renderMoneyDialog();
    renderGoal();
  }
  function renderMoneyDialog() {
    const L = state.ledger || { items: [], fixed: [] };
    const show = acctVisible();
    $("acctToggle").setAttribute("aria-checked", String(show));
    $("acctToggle").setAttribute("aria-label", show ? "隱藏完整帳號" : "顯示完整帳號");
    const accts = bankAccts();
    $("acctList").innerHTML = accts.length ? accts.map((a) =>
      `<li><span class="n">${acctLabel(a)}</span><span class="m"></span><button class="del" type="button" data-del-acct="${a.id}" aria-label="刪除 ${esc(a.bank)} 帳戶">刪除</button></li>`
    ).join("") : `<li class="empty-note">先在這裡加入銀行帳戶，登打資產時就能直接點選帳戶。</li>`;
    const groups = [["asset", "資產"], ["debt", "負債"]];
    $("balList").innerHTML = L.items.length ? groups.map(([k, label]) => {
      const rows = L.items.filter((i) => i.kind === k);
      if (!rows.length) return "";
      const sum = rows.reduce((s, i) => s + toTWD(i.amount, i.cur), 0);
      return `<li><span class="n sum">${label}合計</span><span class="m">NT$ ${money(sum)}</span><span></span></li>` +
        rows.map((i) => {
          const pays = i.pays || [], paid = pays.reduce((s, p) => s + p.amount, 0), last = pays[pays.length - 1];
          const note = !pays.length ? "" : i.amount <= 0 ? "已還清"
            : `已還 ${money(paid)}・最近 ${+last.date.slice(5, 7)}/${+last.date.slice(8)}`;
          const ac = i.acct && acctOf(i.acct);
          return `<li><span class="n">${ac ? acctLabel(ac) : esc(i.name)}${note ? `<small>${note}</small>` : ""}</span><span class="m">${i.cur === "USD" ? "US$" : "NT$"} ${money(i.amount)}</span><button class="del" type="button" data-del-item="${i.id}" aria-label="刪除 ${esc(i.name)}">刪除</button></li>`;
        }).join("");
    }).join("") : `<li class="empty-note">例：活存、定存、股票、保單價值是資產；房貸、車貸、信貸是負債。</li>`;
    syncBalForm();
    const fx = [...L.fixed].sort((a, b) => a.day - b.day);
    $("fixList").innerHTML = fx.length ? fx.map((f) =>
      `<li><span class="n">每月 ${f.day} 號・${esc(f.name)}<small>${f.dir === "out" ? "支出" : "收入"}</small></span><span class="m ${f.dir}">${f.dir === "out" ? "−" : "+"}${money(f.amount)}</span><button class="del" type="button" data-del-fixed="${f.id}" aria-label="刪除 ${esc(f.name)}">刪除</button></li>`
    ).join("") : `<li class="empty-note">例：房租 5 號、信用卡 12 號、薪水 10 號。</li>`;
  }
  // 銀行帳號：預設只顯示前 4 碼與末 5 碼，中間有幾位就用幾個＊；開關只記在這台裝置
  function acctVisible() { try { return localStorage.getItem("jarvis.acctVisible") === "1"; } catch { return false; } }
  const maskNo = (no) => { const d = String(no || ""); return acctVisible() || d.length <= 9 ? d : d.slice(0, 4) + "＊".repeat(d.length - 9) + d.slice(-5); };
  const bankAccts = () => (state.ledger && state.ledger.accounts) || [];
  const acctOf = (id) => bankAccts().find((a) => a.id === id);
  const acctLabel = (a) => `${esc(a.bank)}<span class="acct-no">${maskNo(a.no)}</span>`;
  $("acctToggle").addEventListener("click", () => {
    try { localStorage.setItem("jarvis.acctVisible", acctVisible() ? "0" : "1"); } catch {}
    renderMoneyDialog();
  });
  // 淨資產顯示開關：只記在這台裝置，預設隱藏
  function nwVisible() { try { return localStorage.getItem("jarvis.nwVisible") === "1"; } catch { return false; } }
  $("nwToggle").addEventListener("click", () => {
    try { localStorage.setItem("jarvis.nwVisible", nwVisible() ? "0" : "1"); } catch {}
    renderMoney();
  });
  function saveLedger(mut) {
    if (!state.ledger) state.ledger = { items: [], fixed: [], income: [] };
    if (!state.ledger.income) state.ledger.income = [];
    if (!state.ledger.accounts) state.ledger.accounts = [];
    state.ledger.goal = GOAL;
    mut(state.ledger); persist(); renderMoney();
  }

  /* ---------- 每月收入目標 ---------- */
  const GOAL = Number(CFG.incomeGoal) || 180000;
  const monthKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const todayIso = () => { const d = new Date(); return `${monthKey(d)}-${pad(d.getDate())}`; };
  const monthIncome = () => ((state.ledger && state.ledger.income) || []).filter((x) => (x.date || "").startsWith(monthKey()));
  function renderGoal() {
    const list = monthIncome();
    const sum = list.reduce((s, x) => s + (x.amount || 0), 0);
    const pct = GOAL ? (sum / GOAL) * 100 : 0;
    const shown = pct >= 100 ? Math.floor(pct) : Math.round(pct * 10) / 10;
    $("goalLabel").textContent = `${new Date().getMonth() + 1} 月收入目標`;
    $("goalPct").textContent = `${shown}%`;
    $("goalFill").style.width = `${Math.min(pct, 100)}%`;
    $("goalBar").setAttribute("aria-valuenow", String(Math.min(Math.round(pct), 100)));
    $("goalNow").textContent = money(sum);
    $("goalTarget").textContent = money(GOAL);
    $("goalLeft").textContent = sum >= GOAL ? `已超標 ${money(sum - GOAL)}` : `還差 ${money(GOAL - sum)}`;
    $("goal").classList.toggle("done", sum >= GOAL);
    // 對話框：本月進帳明細
    $("incHint").textContent = `本月 ${list.length} 筆・NT$ ${money(sum)}`;
    const rows = [...list].sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.u || 0) - (a.u || 0));
    $("incList").innerHTML = rows.length ? rows.map((x) =>
      `<li><span class="n">${+x.date.slice(5, 7)}/${x.date.slice(8)}${x.note ? `・${esc(x.note)}` : ""}<small>進帳</small></span><span class="m in">+${money(x.amount)}</span><button class="del" type="button" data-del-inc="${x.id}" aria-label="刪除這筆進帳">刪除</button></li>`
    ).join("") : `<li class="empty-note">這個月還沒有進帳。有收入的那天登打一筆，上方進度條會自動更新；每月 1 日重新計算。</li>`;
  }
  $("iDate").value = todayIso();
  $("incForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const amount = num($("iAmt").value), date = $("iDate").value;
    if (!(amount > 0)) { $("iAmt").focus(); return; }
    if (!date) { $("iDate").focus(); return; }
    saveLedger((L) => L.income.push(stamp({ id: uid(), date, amount, note: $("iNote").value.trim() })));
    $("iAmt").value = ""; $("iNote").value = ""; $("iDate").value = todayIso(); $("iAmt").focus();
  });
  $("incList").addEventListener("click", (e) => { const id = e.target.dataset.delInc; if (id) saveLedger((L) => { L.income = L.income.filter((x) => x.id !== id); bury(id); }); });
  // 跨月時自動歸零：每分鐘檢查一次月份
  let goalMonth = monthKey();
  setInterval(() => { if (monthKey() !== goalMonth) { goalMonth = monthKey(); $("iDate").value = todayIso(); renderGoal(); } }, 60000);
  $("openMoney").addEventListener("click", () => { renderMoneyDialog(); open("dlgMoney"); });
  // 還款：下拉選「還款」後，項目欄換成現有負債清單；金額從該筆負債扣除，並留下日期紀錄（pays）
  function syncBalForm() {
    const pay = $("bKind").value === "pay";
    const accts = bankAccts(), useAcct = $("bKind").value === "asset" && accts.length > 0;
    const keepA = $("bAcct").value;
    $("bAcct").innerHTML = accts.map((a) => `<option value="${a.id}">${esc(a.bank)} ${maskNo(a.no)}</option>`).join("") + `<option value="">其他（自行輸入）</option>`;
    // 預設選第一個帳戶；使用者自己改選過（含「其他」）才沿用他的選擇
    const picked = $("bAcct").dataset.picked === "1" && [...accts.map((a) => a.id), ""].includes(keepA);
    $("bAcct").value = picked ? keepA : (accts[0] ? accts[0].id : "");
    $("bAcct").hidden = !useAcct;
    const typeName = !pay && !(useAcct && $("bAcct").value);
    const debts = ((state.ledger && state.ledger.items) || []).filter((i) => i.kind === "debt" && i.amount > 0);
    const keep = $("bDebt").value;
    $("bDebt").innerHTML = debts.length
      ? debts.map((i) => `<option value="${i.id}">${esc(i.name)}（剩 ${i.cur === "USD" ? "US$" : "NT$"} ${money(i.amount)}）</option>`).join("")
      : `<option value="">目前沒有未還清的負債</option>`;
    if (debts.some((i) => i.id === keep)) $("bDebt").value = keep;
    $("bName").hidden = !typeName; $("bName").required = typeName;
    $("bDebt").hidden = !pay; $("bCur").hidden = pay;
    const existing = !pay && useAcct && $("bAcct").value && ((state.ledger && state.ledger.items) || []).find((i) => i.kind === "asset" && i.acct === $("bAcct").value);
    $("bAmt").placeholder = pay ? "這次還款金額" : existing ? `目前餘額 ${money(existing.amount)}，填新餘額` : "金額";
    $("bBtn").textContent = pay ? "還款" : existing ? "更新" : "新增";
  }
  $("bKind").addEventListener("change", syncBalForm);
  $("bAcct").addEventListener("change", () => { $("bAcct").dataset.picked = "1"; syncBalForm(); });
  $("acctForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const bank = $("aBank").value.trim(), no = $("aNo").value.replace(/\D/g, "");
    if (!bank) { $("aBank").focus(); return; }
    if (no.length < 6) { $("aNo").focus(); return; }
    saveLedger((L) => L.accounts.push(stamp({ id: uid(), bank, no })));
    $("aBank").value = ""; $("aNo").value = ""; $("aBank").focus();
  });
  $("acctList").addEventListener("click", (e) => {
    const id = e.target.dataset.delAcct; if (!id) return;
    saveLedger((L) => {
      const a = L.accounts.find((x) => x.id === id);
      // 刪除帳戶時，掛在它底下的資產保留，名稱改用銀行名稱
      L.items.forEach((i) => { if (i.acct === id) { i.name = a ? a.bank : i.name; delete i.acct; touch(i); } });
      L.accounts = L.accounts.filter((x) => x.id !== id); bury(id);
    });
  });
  $("balForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const amount = num($("bAmt").value);
    if ($("bKind").value === "pay") {
      const id = $("bDebt").value;
      if (!id) return;
      if (!(amount > 0)) { $("bAmt").focus(); return; }
      saveLedger((L) => {
        const d = L.items.find((i) => i.id === id); if (!d) return;
        const paid = Math.min(amount, d.amount);
        d.amount = Math.round((d.amount - paid) * 100) / 100;
        d.pays = [...(d.pays || []), { date: todayIso(), amount: paid }];
        touch(d);
      });
      $("bAmt").value = ""; $("bAmt").focus();
      return;
    }
    if (!(amount >= 0)) { $("bAmt").focus(); return; }
    const acct = !$("bAcct").hidden && $("bAcct").value;
    if (acct) {
      // 同一個帳戶只留一筆資產：已有就更新餘額
      const a = acctOf(acct);
      saveLedger((L) => {
        const cur = L.items.find((i) => i.kind === "asset" && i.acct === acct);
        if (cur) { cur.amount = amount; cur.cur = $("bCur").value; touch(cur); }
        else L.items.push(stamp({ id: uid(), kind: "asset", acct, name: a ? a.bank : "帳戶", amount, cur: $("bCur").value }));
      });
      $("bAmt").value = ""; $("bAmt").focus();
      return;
    }
    saveLedger((L) => L.items.push(stamp({ id: uid(), kind: $("bKind").value, name: $("bName").value.trim(), amount, cur: $("bCur").value })));
    $("bName").value = ""; $("bAmt").value = ""; $("bName").focus();
  });
  $("fixForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const amount = num($("fAmt").value), day = parseInt($("fDay").value, 10);
    if (!(amount >= 0) || !(day >= 1 && day <= 31)) return;
    saveLedger((L) => L.fixed.push(stamp({ id: uid(), dir: $("fDir").value, name: $("fName").value.trim(), day, amount })));
    $("fName").value = ""; $("fDay").value = ""; $("fAmt").value = ""; $("fName").focus();
  });
  $("balList").addEventListener("click", (e) => { const id = e.target.dataset.delItem; if (id) saveLedger((L) => { L.items = L.items.filter((i) => i.id !== id); bury(id); }); });
  $("fixList").addEventListener("click", (e) => { const id = e.target.dataset.delFixed; if (id) saveLedger((L) => { L.fixed = L.fixed.filter((f) => f.id !== id); bury(id); }); });

  fetch("https://open.er-api.com/v6/latest/USD").then((r) => r.json()).then((j) => {
    if (j.result !== "success") throw new Error();
    state.fx = j.rates.TWD;
    $("fxUsd").textContent = state.fx.toFixed(3);
    renderMoney();
  }).catch(() => { $("fxUsd").textContent = "—"; });

  /* ---------- 備份與還原 ---------- */
  $("syncBtn").addEventListener("click", () => { $("backupHint").textContent = ""; $("syncMsg").textContent = ""; cloud.renderStatus(); cloud.pushStatus(); open("dlgSync"); });
  $("exportBtn").addEventListener("click", () => {
    const data = { app: "jarvis", version: 1, exported: new Date().toISOString(), clients: state.clients, book: state.book, people: state.people, ledger: state.ledger, agenda: state.agenda, todos: state.todos };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const d = new Date(); a.download = `jarvis-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    $("backupHint").textContent = "備份已下載。檔案含個人資料，請勿上傳到 GitHub。";
  });
  $("restoreInput").addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.app !== "jarvis") throw new Error("這不是 A.R.T.H.U.R. 的備份檔");
      const st = (arr) => (arr || []).map((x) => ({ ...x, u: Date.now() }));
      state.clients = d.clients || null; state.book = d.book || null; state.people = st(d.people); state.agenda = st(d.agenda); state.todos = st(d.todos);
      state.ledger = d.ledger ? { items: st(d.ledger.items), fixed: st(d.ledger.fixed), income: st(d.ledger.income), accounts: st(d.ledger.accounts), goal: GOAL } : null;
      store.set(KEYS.clients, state.clients); store.set(KEYS.book, state.book);
      persist(); renderPeople(); renderMoney();
      $("backupHint").textContent = "已還原。";
    } catch (err) { $("backupHint").textContent = `還原失敗：${err.message}`; }
    e.target.value = "";
  });

  /* ---------- Supabase 雲端同步 ---------- */
  const cloud = (() => {
    const sb = CFG.supabaseUrl && CFG.supabaseKey && window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey) : null;
    let user = null, timer = null, lastSync = null, busy = false, again = false;
    const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    function renderStatus(msg) {
      const b = $("syncBtn");
      b.textContent = user ? (lastSync ? `已同步 ${fmtTime(lastSync)}` : "同步中…") : "登入同步";
      b.classList.toggle("on", !!user);
      $("syncOut").hidden = !!user; $("syncIn").hidden = !user;
      if (user) {
        $("syncWho").textContent = user.email;
        $("syncState").textContent = lastSync ? `上次同步：${lastSync.toLocaleString("zh-TW", { hour12: false })}` : "尚未同步";
      }
      if (msg !== undefined) $("syncMsg").textContent = msg;
    }
    const snapshot = () => Object.fromEntries(SYNCED.map((k) => [k, state[k]]));
    function apply(data) {
      SYNCED.forEach((k) => { state[k] = data[k] ?? (["ledger", "gcal", "routines"].includes(k) ? null : k === "tomb" ? {} : []); });
      SYNCED.forEach((k) => store.set(KEYS[k], state[k]));
      renderPeople(); renderMoney(); renderAgenda();
      if ($("dlgAgenda").open) renderAgendaDialog();
    }
    // 合併兩份資料：以 id 聯集，同一筆取較新的（u），墓碑裡的才算刪除。
    // 任何一邊是空的或舊的，都不會把另一邊的資料蓋掉。
    function mergeList(a, b, tomb) { // a = 本機, b = 雲端
      const m = new Map();
      // 雲端（b）先放，同時間時以雲端為準（例如在 Discord 上按了完成待辦）
      for (const x of [...(b || []), ...(a || [])]) {
        if (!x || !x.id || tomb[x.id]) continue;
        const cur = m.get(x.id);
        if (!cur || (x.u || 0) > (cur.u || 0)) m.set(x.id, x);
      }
      return [...m.values()];
    }
    function merge(local, remote) {
      const tomb = { ...(remote.tomb || {}), ...(local.tomb || {}) };
      const keepAfter = Date.now() - 90 * 86400000; // 墓碑保留 90 天
      Object.keys(tomb).forEach((id) => { if (tomb[id] < keepAfter) delete tomb[id]; });
      const L = local.ledger || {}, R = remote.ledger || {};
      const hasLedger = local.ledger || remote.ledger;
      const newer = (x, y) => (!x ? y : !y ? x : (x.date || "") >= (y.date || "") ? x : y);
      return {
        tomb,
        people: mergeList(local.people, remote.people, tomb),
        agenda: mergeList(local.agenda, remote.agenda, tomb),
        todos: mergeList(local.todos, remote.todos, tomb),
        ledger: hasLedger ? { items: mergeList(L.items, R.items, tomb), fixed: mergeList(L.fixed, R.fixed, tomb), income: mergeList(L.income, R.income, tomb), accounts: mergeList(L.accounts, R.accounts, tomb), goal: GOAL } : null,
        gcal: newer(local.gcal, remote.gcal),
        routines: CFG.routines,
      };
    }
    const canon = (d) => JSON.stringify(SYNCED.map((k) => { const v = d[k]; return Array.isArray(v) ? [...v].sort((a, b) => String(a.id).localeCompare(String(b.id))) : v ?? null; }));
    // 同步 = 讀雲端 → 合併 → 套用到本機 → 有差異才寫回雲端
    async function sync() {
      if (!user) return;
      if (busy) { again = true; return; }
      busy = true;
      try {
        const { data, error } = await sb.from("jarvis_state").select("data").eq("owner", user.id).maybeSingle();
        if (error) throw error;
        const remote = data?.data || {};
        const merged = merge(snapshot(), remote);
        // 套用前留一份本機備份（最近 3 份），以防萬一
        try { const bk = store.get("jarvis.localBackups", []); bk.unshift({ at: Date.now(), data: snapshot() }); store.set("jarvis.localBackups", bk.slice(0, 3)); } catch {}
        apply(merged);
        if (canon(merged) !== canon(remote)) {
          const { error: e2 } = await sb.from("jarvis_state").upsert({ owner: user.id, data: merged, updated_at: new Date().toISOString() });
          if (e2) throw e2;
        }
        lastSync = new Date(); renderStatus();
      } catch (err) { renderStatus(`同步失敗：${err.message}`); }
      finally { busy = false; if (again) { again = false; sync(); } }
    }
    const pull = sync;
    // 東石家族辦公室的客戶（唯讀）
    async function loadClients() {
      if (!user) return;
      const c = await sb.from("clients").select("id, name:data->>name, birthday:data->>birthday, last_checkup:data->>last_checkup, policies:data->policies");
      if (c.error) return;
      state.cloudClients = (c.data || []).map((r) => ({ name: String(r.name || "").trim(), birthday: normDate(r.birthday) })).filter((r) => r.name && r.birthday);
      const p = await sb.from("policies").select("data");
      const k = await sb.from("client_consents").select("client_id, created_at");
      const fa = await sb.from("fin_assets").select("client_id, category, name, status").in("category", ["house", "land", "vehicle"]);
      state.cloudPolicies = p.error ? null : (p.data || []).length;
      try { state.svc = buildSvc((c.data || []).map((r) => ({ ...r, policies: Array.isArray(r.policies) ? r.policies : [] })), p.error ? [] : p.data || [], k.error ? null : k.data || [], fa.error ? null : fa.data || []); }
      catch (e) { console.warn("[svc]", e); state.svc = { items: [], noCheck: [], noConsent: [] }; }
      renderPeople();
      try { renderSvc(); } catch (e) { console.warn("[svc render]", e); }
    }
    // 手機通知（Web Push）
    const FN = `${CFG.supabaseUrl}/functions/v1/jarvis-line`;
    const pushSupported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    const b64ToBytes = (b64) => { const s = atob((b64 + "=".repeat((4 - b64.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
    async function currentSub() { const reg = await navigator.serviceWorker.ready; return reg.pushManager.getSubscription(); }
    async function pushStatus() {
      const show = (state, hint, on) => {
        $("pushState").textContent = state; $("pushHint").textContent = hint || "";
        $("pushOn").hidden = !!on || !pushSupported; $("pushTest").hidden = !on; $("pushOff").hidden = !on;
      };
      if (!pushSupported) return show("不支援", isIOS && !standalone ? "iPhone 要先用 Safari「加入主畫面」，再從主畫面的 A.R.T.H.U.R. 開啟，才能開通知（需 iOS 16.4 以上）。" : "這個瀏覽器不支援推播通知。");
      if (Notification.permission === "denied") return show("已封鎖", "請到手機「設定 → 通知 → ARTHUR」打開通知。");
      const sub = await currentSub().catch(() => null);
      show(sub ? "已開啟" : "未開啟", sub ? `每天 ${CFG.routines.map((r) => `${r.time} ${r.label}${r.at && r.at !== r.time ? `（${r.at}）` : ""}`).join("、")} 會推播提醒。` : "", !!sub);
    }
    $("pushOn").addEventListener("click", async () => {
      if (!user) return;
      try {
        // 必須直接由點擊觸發，iPhone 才會跳出允許通知的視窗
        const perm = await Notification.requestPermission();
        if (perm !== "granted") return pushStatus();
        const { publicKey } = await (await fetch(`${FN}?vapid=1`)).json();
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
        const j = sub.toJSON();
        const { error } = await sb.from("jarvis_push_subs").upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device: navigator.userAgent.slice(0, 200) });
        if (error) throw error;
        await pushStatus(); $("pushHint").textContent = "已開啟，正在傳送測試通知…"; await testPush();
      } catch (err) { $("pushHint").textContent = `開啟失敗：${err.message}`; }
    });
    async function testPush() {
      const { data, error } = await sb.functions.invoke("jarvis-line", { body: { action: "test-push" } });
      $("pushHint").textContent = error ? `測試通知失敗：${error.message}` : data?.sent ? "測試通知已送出，請看看手機。" : "沒有送出，請重新開啟通知。";
    }
    $("pushTest").addEventListener("click", testPush);
    $("pushOff").addEventListener("click", async () => {
      const sub = await currentSub().catch(() => null);
      if (sub) { await sb.from("jarvis_push_subs").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); }
      pushStatus();
    });
    // 生活提醒存到雲端，讓後端知道幾點要提醒
    function syncRoutines() { /* merge() 一律寫入 config.js 的 routines */ }
    async function onUser(u) {
      if (u && CFG.ownerId && u.id !== CFG.ownerId) { await sb.auth.signOut({ scope: "local" }); alert("亞瑟只為葉里克先生服務。"); u = null; }
      user = u || null;
      if (!user) { state.cloudClients = null; state.cloudPolicies = null; state.svc = null; renderSvc(); lastSync = null; renderStatus(); renderPeople(); projects.load(); return; }
      renderStatus(); await pull(); syncRoutines(); await mfaGate(); await loadClients(); projects.load();
    }
    // 雙重驗證：帳號在東石系統綁定過驗證 App，就要輸入 6 位數才讀得到客戶資料（資料庫把關）
    let mfaAsked = false;
    async function mfaGate() {
      try {
        const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
        if (!aal || aal.currentLevel === "aal2" || aal.nextLevel !== "aal2" || mfaAsked) return;
        const { data: f } = await sb.auth.mfa.listFactors();
        const factor = (f?.totp || []).find((x) => x.status === "verified");
        if (!factor) return;
        mfaAsked = true;
        for (let i = 0; i < 3; i++) {
          const code = (window.prompt(i ? "驗證碼不正確，請再輸入一次手機驗證 App「東石家辦」的 6 位數字：" : "雙重驗證：請輸入手機驗證 App「東石家辦」的 6 位數字（客戶資料需要驗證才看得到）") || "").replace(/\D/g, "");
          if (!code) return;
          const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
          if (!error) { mfaAsked = false; return; }
        }
      } catch (e) { console.warn("[mfa]", e); }
    }
    if (sb) {
      sb.auth.getSession().then(({ data }) => onUser(data.session?.user));
      sb.auth.onAuthStateChange((evt, session) => { if (evt === "SIGNED_IN" || evt === "SIGNED_OUT") onUser(session?.user); });
      document.addEventListener("visibilitychange", () => { if (!document.hidden) { pull(); loadClients(); } });
      setInterval(() => { pull(); }, 5 * 60000);
    }
    $("loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!sb) { renderStatus("無法載入 Supabase 元件，請檢查網路或 config.js。"); return; }
      renderStatus("登入中…");
      const { error } = await sb.auth.signInWithPassword({ email: $("lEmail").value.trim(), password: $("lPass").value });
      if (error) renderStatus(error.message === "Invalid login credentials" ? "Email 或密碼不正確。" : `登入失敗：${error.message}`);
      else { $("lPass").value = ""; renderStatus(""); }
    });
    $("logoutBtn").addEventListener("click", () => sb && sb.auth.signOut({ scope: "local" })); // 只登出亞瑟，不影響東石家辦
    $("syncNow").addEventListener("click", async () => { await pull(); await loadClients(); });
    return {
      sb, get user() { return user; },
      renderStatus, pushStatus,
      schedulePush() { if (!user) return; clearTimeout(timer); timer = setTimeout(sync, 1200); },
    };
  })();

  /* ---------- 專案指揮中心 ---------- */
  var projects = (() => {
    let hub = null;
    const HEALTH = { ok: ["正常", "ok"], running: ["執行中", "run"], fail: ["需要處理", "bad"], unknown: ["無法讀取", "unk"] };
    const AVATAR = { arthur: "assets/projects/arthur.png", "eastone.saga": "assets/projects/saga.png", "eastone.ecommerce": "assets/projects/ec.png", "eastone.trader": "assets/projects/trader.png", "eastone.dpf": "assets/projects/dpf.png", "eastone.com": "assets/projects/com.png", "eastone.stock": "assets/projects/stock.png" };
    const avatar = (x) => AVATAR[x.repo] ? `<img class="pav" src="${AVATAR[x.repo]}" alt="" width="34" height="34" loading="lazy">` : `<span class="pav pav-txt" aria-hidden="true">${esc((x.name || x.repo).trim().charAt(0))}</span>`;
    const ago = (iso) => {
      if (!iso) return "–";
      const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
      return m < 1 ? "剛剛" : m < 60 ? `${m} 分鐘前` : m < 1440 ? `${Math.round(m / 60)} 小時前` : `${Math.round(m / 1440)} 天前`;
    };
    const list = () => (hub?.projects || []).map((p) => ({ ...p, ...(hub.status?.[p.repo] || { health: "unknown", note: "尚未檢查" }) }));
    // 專案模式的六塊：左邊東石家辦／行情／交易，右邊東石影音／電商／數位
    const TILE_NAME = { "eastone.com": "東石家辦", "eastone.stock": "東石行情", "eastone.trader": "東石交易", "eastone.saga": "東石影音", "eastone.ecommerce": "東石電商", "eastone.dpf": "東石數位" };
    // 東石電商：蝦皮分潤每月最後一天 23:50（台北）結案；撥款日見下表，之後預設為次月 25 日
    const EC_PAYOUT = { "2026-09": "2026-11-10", "2026-10": "2026-12-10", "2026-11": "2026-12-28", "2026-12": "2027-01-25" };
    const TPE = 8 * 3600000;
    const ym = (y, m) => `${y}-${String(m + 1).padStart(2, "0")}`;
    function ecClose(now = Date.now()) {
      const t = new Date(now + TPE);
      let y = t.getUTCFullYear(), m = t.getUTCMonth();
      let at = Date.UTC(y, m + 1, 0, 23, 50) - TPE;          // 當月最後一天 23:50 台北
      if (now >= at) { m += 1; if (m > 11) { m = 0; y += 1; } at = Date.UTC(y, m + 1, 0, 23, 50) - TPE; }
      return { month: m + 1, at };
    }
    function ecPayout(now = Date.now()) {
      // 從 2026 年 9 月業績往後找第一個還沒到（含當天）的撥款日
      let y = 2026, m = 8;
      for (let i = 0; i < 36; i++) {
        const key = ym(y, m);
        const date = EC_PAYOUT[key] || ym(m === 11 ? y + 1 : y, (m + 1) % 12) + "-25";
        const end = Date.parse(date + "T23:59:59+08:00");
        if (end >= now) {
          const days = Math.ceil((Date.parse(date + "T00:00:00+08:00") - now) / 86400000);
          return { salesMonth: m + 1, date, days: Math.max(days, 0) };
        }
        m += 1; if (m > 11) { m = 0; y += 1; }
      }
      return null;
    }
    const pad2 = (n) => String(n).padStart(2, "0");
    function countdown(ms) {
      if (ms <= 0) return "已結案";
      const s = Math.floor(ms / 1000), d = Math.floor(s / 86400);
      return `${d} 天 ${pad2(Math.floor(s / 3600) % 24)}:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`;
    }
    function ecTimerHtml() {
      const c = ecClose(), p = ecPayout();
      const pd = p ? `${+p.date.slice(5, 7)}/${+p.date.slice(8, 10)}` : "";
      return `<div class="pt-close"><span>${c.month} 月業績結案</span><b data-close-at="${c.at}">${countdown(c.at - Date.now())}</b></div>`
        + (p ? `<div class="pt-close pt-pay"><span>下次撥款・${p.salesMonth} 月業績</span><b>${pd}${p.days ? `（${p.days} 天後）` : "（今天）"}</b></div>` : "");
    }
    // 營登門檻：蝦皮分潤單月佣金滿 NT$50,000 就要改企業申報、辦公司營登（不跨月累積；數字取自 arthur-hub 帶回的「本月佣金」，依台北時間下單月份）
    const EC_GOAL = 50000;
    function ecGoalHtml(x) {
      const m = (x.metrics || []).find((k) => k.label === "本月佣金");
      if (!m) return "";
      const v = Number(String(m.value).replace(/[^\d.]/g, "")) || 0, p = Math.min(v / EC_GOAL * 100, 100);
      const st = p >= 100 ? " done" : p >= 80 ? " near" : "";
      const tail = p >= 100 ? "已達門檻：改企業申報、辦營登" : `還差 NT$${Math.max(EC_GOAL - v, 0).toLocaleString("en-US")}`;
      return `<div class="ec-goal${st}" title="單月佣金滿 NT$50,000 要改企業申報、處理公司營登（不跨月累積）">
        <div class="eg-top"><span>${new Date(Date.now() + TPE).getUTCMonth() + 1} 月營登門檻</span><b>NT$${Math.round(v).toLocaleString("en-US")} / 50,000</b></div>
        <i><b style="width:${p}%"></b></i><small>${pctTxt(p)}・${tail}</small></div>`;
    }
    setInterval(() => {
      if ($("grid").dataset.mode !== "proj") return;
      document.querySelectorAll("[data-close-at]").forEach((el) => {
        const left = +el.dataset.closeAt - Date.now();
        if (left <= 0) { renderTiles(list()); return; }   // 結案一過就換下個月
        el.textContent = countdown(left);
      });
    }, 1000);

    // ---------- 東石影音：營利進度（eastone.saga 的 stats/monetization.json，由 arthur-hub 每 10 分鐘帶回） ----------
    const PLAT = { youtube: "YouTube", instagram: "Instagram", threads: "Threads", tiktok: "TikTok" };
    const big = (n) => { n = Number(n) || 0; return n >= 10000 ? `${+(n / 10000).toFixed(n >= 1e6 ? 0 : 1)} 萬` : n.toLocaleString("zh-TW", { maximumFractionDigits: 1 }); };
    const pctTxt = (p) => { p = Number(p) || 0; return `${p >= 10 || p === 0 ? Math.floor(p) : p.toFixed(1)}%`; };
    const nextTier = (pl) => (pl?.tiers ?? []).find((t) => !t.achieved) ?? (pl?.tiers ?? []).slice(-1)[0];
    function monetStrip(m) {
      if (!m?.progress) return "";
      const rows = Object.keys(PLAT).filter((k) => m.progress[k]).map((k) => {
        const t = nextTier(m.progress[k]), err = m.raw?.[k]?.error;
        const p = err ? 0 : Math.min(Number(t?.pct) || 0, 100);
        return `<div class="mn-row${err ? " off" : ""}" title="${esc(t?.name ?? "")}"><span>${PLAT[k]}</span><i><b style="width:${p}%"></b></i><em>${err ? "—" : t?.achieved ? "達成" : pctTxt(p)}</em></div>`;
      }).join("");
      return `<div class="mn-strip">${rows}</div>`;
    }
    function monetDialog(m) {
      $("monetMeta").textContent = m?.updated ? `每天更新・上次 ${m.updated.replace("T", " ").slice(0, 16)}` : "尚無資料";
      $("monetGrid").innerHTML = Object.keys(PLAT).filter((k) => m?.progress?.[k]).map((k) => {
        const raw = m.raw?.[k] ?? {}, acct = raw.channel || raw.account || "";
        const tiers = m.progress[k].tiers.map((t) => {
          const reqs = t.requirements.map((r) => {
            const eta = r.eta ? `・預計 ${r.eta.slice(5).replace("-", "/")}` : "";
            const pace = r.per_day ? `・每天 +${big(r.per_day)}` : "";
            return `<li class="${r.either ? "either" : ""}${r.closest ? " closest" : ""}"><div class="mr-top"><span>${esc(r.label)}${r.either ? `<em>擇一</em>` : ""}</span>
              <b>${r.current == null ? "—" : big(r.current)} / ${big(r.target)}</b></div><i><b style="width:${Math.min(Number(r.pct) || 0, 100)}%"></b></i>
              <small>${pctTxt(r.pct)}${pace}${eta}</small></li>`;
          }).join("");
          return `<div class="mt${t.achieved ? " done" : ""}"><div class="mt-head"><h5>${esc(t.name)}</h5><span>${t.achieved ? "已達成" : pctTxt(t.pct)}</span></div>
            <i class="mt-bar"><b style="width:${Math.min(Number(t.pct) || 0, 100)}%"></b></i><ul>${reqs}</ul></div>`;
        }).join("");
        return `<section class="mcard${raw.error ? " off" : ""}"><header><h4>${PLAT[k]}</h4>${acct ? `<span>${esc(acct)}</span>` : ""}</header>
          ${raw.error ? `<p class="m-err">${esc(raw.error)}</p>` : ""}${tiers}</section>`;
      }).join("") || `<p class="hint">還沒有營利資料。</p>`;
    }
    $("monetAll").addEventListener("click", () => { $("dlgMonet").close(); render(); open("dlgProjects"); });

    function renderTiles(items) {
      const by = Object.fromEntries(items.map((x) => [x.repo, x]));
      document.querySelectorAll(".ptile").forEach((el) => {
        const repo = el.dataset.repo, x = by[repo] || { repo, health: "unknown", note: "尚未加入專案清單" };
        const [label, cls] = HEALTH[x.health] || HEALTH.unknown;
        el.className = `ptile ${el.classList.contains("side-l") ? "side-l" : "side-r"} ${cls}`;
        // 沒有成果數字的專案（網站、工具）改顯示健康狀況
        const wf = x.workflows || [];
        const fallback = [
          x.site ? { label: "網站", value: x.site.ok ? "正常運作" : `打不開（${x.site.code || "連不上"}）` } : null,
          wf.length ? { label: "自動流程", value: `${wf.length} 個・${(x.failed || []).length ? `${x.failed.length} 個失敗` : "全部正常"}` } : null,
          x.pushed_at ? { label: "最後更新", value: ago(x.pushed_at) } : null,
          { label: "可見度", value: x.private ? "私人" : "公開" },
        ].filter(Boolean);
        // 沒有網站的專案（例如東石交易）：可見度放在「最後更新」正下方（右欄）
        if (!x.site && fallback.length === 3) fallback[2].col2 = true;
        // 東石電商只留營登門檻與結案倒計時（累計佣金、近 7 天不顯示）
        const mlist = repo === "eastone.ecommerce" ? [] : (x.metrics && x.metrics.length ? x.metrics : fallback).slice(0, repo === "eastone.saga" && x.monet ? 2 : 4);
        const metrics = mlist.map((m) => `<div class="pm"${m.col2 ? ' style="grid-column:2"' : ""}><span>${esc(m.label)}</span><b>${esc(m.value)}</b></div>`).join("");
        const fails = (x.failed || []).map((f) => `「${esc(f.name)}」失敗`).join("、");
        // 東石電商的標題（近 7 天佣金）跟下面數字重複，省下空間給結案倒計時
        const line = fails || (repo === "eastone.ecommerce" ? "" : x.headline) || (x.kind === "readonly" ? "只讀監看：A.R.T.H.U.R. 不會對這個專案下任何指令" : x.note || "");
        el.innerHTML = `<header class="pt-head">${avatar({ ...x, name: TILE_NAME[repo] })}
            <div class="pt-name"><h3>${TILE_NAME[repo]}</h3><p>${esc(repo)}${x.pushed_at ? `・更新於 ${ago(x.pushed_at)}` : ""}</p></div>
            <span class="ptag ${cls}">${label}</span></header>
          ${line ? `<p class="pt-head-line${fails ? " bad" : ""}">${esc(line)}</p>` : ""}
          ${metrics ? `<div class="pms">${metrics}</div>` : ""}
          ${repo === "eastone.ecommerce" ? ecGoalHtml(x) + ecTimerHtml() : ""}
          ${repo === "eastone.saga" ? monetStrip(x.monet) : ""}
          <p class="pt-foot">${x.site ? `<a href="${esc(x.site.url)}" target="_blank" rel="noopener">開啟網站 ↗</a>${x.site.ok ? "" : `<span class="bad">網站打不開</span>`}` : ""}${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">GitHub ↗</a>` : ""}</p>`;
      });
    }
    function summaryHtml() {
      if (!hub) return "專案狀態讀取中…";
      const repos = Object.keys(TILE_NAME), items = list().filter((x) => repos.includes(x.repo));
      const n = (h) => items.filter((x) => x.health === h).length;
      const bad = n("fail");
      return `專案 <b>${items.length}</b> 個・<b>${n("ok")}</b> 正常・<b>${n("running")}</b> 執行中・${bad ? `<b class="bad">${bad}</b> 需要處理` : "無異常"}・檢查於 ${ago(hub.scanned_at)}`;
    }
    function render() {
      const sw = $("modeSwitch");
      sw.hidden = !hub;
      if (!hub) { if ($("grid").dataset.mode === "proj") setMode("main", true); return; }
      const items = list();
      const bad = items.filter((x) => x.health === "fail").length;
      $("projDot").className = `proj-dot ${bad ? "bad" : items.some((x) => x.health === "running") ? "run" : "ok"}`;
      $("modeProj").title = bad ? `${bad} 個專案需要處理` : "所有專案正常";
      renderTiles(items);
      if ($("grid").dataset.mode === "proj") renderSummary();
      $("projMeta").textContent = hub.scanned_at ? `上次檢查：${ago(hub.scanned_at)}・每 10 分鐘自動檢查，進度與異常送到 Discord` : "尚未檢查";
      $("projGrid").innerHTML = items.map((x) => {
        const [label, cls] = HEALTH[x.health] || HEALTH.unknown;
        const fails = (x.failed || []).map((f) => `<li><a href="${esc(f.url)}" target="_blank" rel="noopener">「${esc(f.name)}」失敗</a>・${ago(f.at)}</li>`).join("");
        const metrics = (x.metrics || []).map((m) => `<div class="pm"><span>${esc(m.label)}</span><b>${esc(m.value)}</b></div>`).join("");
        return `<article class="proj ${cls}">
          <header>${avatar(x)}<span class="pdot ${cls}"></span><h4>${esc(x.name)}</h4><span class="ptag ${cls}">${label}</span></header>
          <p class="prepo">${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.repo)}</a>` : esc(x.repo)}${x.private ? "・私人" : ""}${x.pushed_at ? `・更新於 ${ago(x.pushed_at)}` : ""}</p>
          ${x.headline ? `<p class="phead">${esc(x.headline)}</p>` : ""}
          ${metrics ? `<div class="pms">${metrics}</div>` : ""}
          ${fails ? `<ul class="pfail">${fails}</ul>` : ""}
          ${x.note ? `<p class="pnote">${esc(x.note)}</p>` : ""}
          ${x.site ? `<p class="psite"><a href="${esc(x.site.url)}" target="_blank" rel="noopener">開啟網站</a>${x.site.ok ? "" : `<span class="bad">・打不開（${x.site.code || "連不上"}）</span>`}</p>` : ""}
          ${x.kind === "readonly" ? `<p class="pnote">只讀監看：A.R.T.H.U.R. 不會對這個專案下任何指令。</p>` : ""}
        </article>`;
      }).join("");
    }
    async function load() {
      const sb = cloud?.sb, user = cloud?.user;
      if (!sb || !user) { hub = null; render(); return; }
      const { data } = await sb.from("arthur_hub").select("projects, status, scanned_at").eq("owner", user.id).maybeSingle();
      hub = data || null; render();
      if (hub && store.get(MODE_KEY) === "proj" && $("grid").dataset.mode !== "proj") setMode("proj", true);
    }
    // 主控 ⇄ 專案：舊的四塊往左右撤出，新的六塊依序飛入
    const MODE_KEY = "arthur.mode";
    let switching = false;
    function setMode(mode, instant = false) {
      const grid = $("grid");
      if (grid.dataset.mode === mode || switching) return;
      store.set(MODE_KEY, mode);
      $("modeMain").setAttribute("aria-checked", String(mode === "main"));
      $("modeProj").setAttribute("aria-checked", String(mode === "proj"));
      const still = instant || matchMedia("(prefers-reduced-motion: reduce)").matches;
      const swap = () => { grid.dataset.mode = mode; renderSummary(); };
      if (still) return swap();
      switching = true;
      grid.classList.add("leaving");
      setTimeout(() => {
        grid.classList.remove("leaving"); swap(); grid.classList.add("entering");
        setTimeout(() => { grid.classList.remove("entering"); switching = false; }, 900);
      }, 420);
    }
    $("modeMain").addEventListener("click", () => setMode("main"));
    $("modeProj").addEventListener("click", () => { render(); setMode("proj"); });
    // 點專案磚（連結以外的地方）打開完整的專案指揮中心
    document.querySelectorAll(".ptile").forEach((el) => el.addEventListener("click", (e) => {
      if (e.target.closest("a")) return;
      // 東石影音有營利資料時，點磚直接看營利進度
      const monet = el.dataset.repo === "eastone.saga" ? hub?.status?.["eastone.saga"]?.monet : null;
      if (monet) { monetDialog(monet); open("dlgMonet"); return; }
      render(); open("dlgProjects");
    }));
    $("projScan").addEventListener("click", async () => {
      const sb = cloud?.sb; if (!sb) return;
      $("projScan").disabled = true; $("projMsg").textContent = "檢查中，約需 10 秒…";
      const { data, error } = await sb.functions.invoke("arthur-hub", { body: { action: "scan" } });
      $("projScan").disabled = false;
      if (error || !data?.ok) { $("projMsg").textContent = "檢查失敗，請稍後再試。"; return; }
      $("projMsg").textContent = data.throttled ? "10 分鐘內已檢查過，顯示上次結果（設定 GitHub 金鑰後可隨時檢查）。" : "已更新。";
      hub = { ...hub, status: data.status, scanned_at: data.scanned_at }; render();
    });
    setInterval(() => { if (!document.hidden) load(); }, 10 * 60000);
    return { load, summaryHtml };
  })();

  /* ---------- 安裝成 App ---------- */
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});
  let installEvt = null;
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (isIOS && !standalone) $("installBtn").hidden = false;
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("installBtn").hidden = false; });
  addEventListener("appinstalled", () => { $("installBtn").hidden = true; });
  $("installBtn").addEventListener("click", async () => {
    if (installEvt) { installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("installBtn").hidden = true; }
    else open("dlgInstall");
  });

  /* ---------- Google（Gmail + 日曆），可同時連接多個帳號 ---------- */
  const SCOPES = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly";
  const ACCT_KEY = "jarvis.gaccounts";
  let tokenClient = null;
  // [{ email, access_token, exp }]；token 只放 sessionStorage，關掉瀏覽器就失效
  let accounts = (() => { try { return JSON.parse(sessionStorage.getItem(ACCT_KEY) || "[]"); } catch { return []; } })();
  // 記住連過哪些信箱，下次一鍵重新連接
  let known = store.get("jarvis.gemails", []);
  const live = () => accounts.filter((a) => a.exp > Date.now());
  const saveAccounts = () => { try { sessionStorage.setItem(ACCT_KEY, JSON.stringify(accounts)); } catch {} store.set("jarvis.gemails", known); };

  const gapi = async (acct, url) => {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${acct.access_token}` } });
    if (r.status === 401) { acct.exp = 0; saveAccounts(); setBtn(); throw new Error("登入已過期"); }
    if (!r.ok) throw new Error(`Google API ${r.status}`);
    return r.json();
  };
  async function loadCalendar() {
    const s = new Date(); s.setHours(0, 0, 0, 0);
    const e = new Date(s); e.setDate(e.getDate() + 1);
    const q = new URLSearchParams({ timeMin: s.toISOString(), timeMax: e.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "20" });
    const results = await Promise.allSettled(live().map((a) => gapi(a, `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(CFG.calendarId)}/events?${q}`)));
    const seen = new Set(), events = [];
    results.forEach((r) => { if (r.status !== "fulfilled") return;
      (r.value.items || []).forEach((ev) => {
        const st = ev.start?.dateTime ? new Date(ev.start.dateTime) : null;
        const item = { time: st ? `${pad(st.getHours())}:${pad(st.getMinutes())}` : "全天", title: ev.summary || "（無標題）", where: ev.location || "" };
        const k = item.time + item.title; if (!seen.has(k)) { seen.add(k); events.push(item); }
      });
    });
    if (!results.some((r) => r.status === "fulfilled")) return;
    state.events = events.sort((a, b) => (a.time === "全天" ? "" : a.time).localeCompare(b.time === "全天" ? "" : b.time));
    // 今天的 Google 行程存一份到雲端，讓 Discord 早安簡報也看得到
    const gcal = { date: todayISO(), events: state.events };
    if (JSON.stringify(gcal) !== JSON.stringify(state.gcal)) { state.gcal = gcal; persist(); }
    renderAgenda();
  }
  function setBtn() {
    const b = $("googleBtn");
    if (!CFG.googleClientId) { b.textContent = "設定 Google"; b.title = "請先在 config.js 填入 googleClientId"; return; }
    const n = live().length;
    b.textContent = n > 1 ? `Google ${n} 個帳號` : n ? "Google 已連接" : "連接 Google";
    b.classList.toggle("on", n > 0);
    renderGoogleDialog();
  }
  function renderGoogleDialog() {
    const emails = [...new Set([...known, ...accounts.map((a) => a.email)])];
    $("gList").innerHTML = emails.length ? emails.map((em) => {
      const a = accounts.find((x) => x.email === em), ok = a && a.exp > Date.now();
      return `<li><span class="n">${esc(em)}</span><span class="m ${ok ? "in" : ""}">${ok ? "已連接" : "未連接"}</span><span class="acts">${ok ? "" : `<button class="edit" type="button" data-g-connect="${esc(em)}">連接</button>`}<button class="del" type="button" data-g-remove="${esc(em)}">移除</button></span></li>`;
    }).join("") : `<li class="empty-note">還沒有連接任何 Google 帳號。</li>`;
  }
  async function refreshGoogle() { if (live().length) await loadCalendar(); }
  function loadGIS() {
    return new Promise((res, rej) => {
      if (window.google?.accounts?.oauth2) return res();
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = res; s.onerror = () => rej(new Error("無法載入 Google 登入元件"));
      document.head.appendChild(s);
    });
  }
  async function connect(hint) {
    if (!CFG.googleClientId) { $("gMsg").textContent = "請先在 config.js 填入 Google OAuth 用戶端 ID（設定步驟見 README.md）。"; return; }
    try {
      await loadGIS();
      tokenClient = tokenClient || google.accounts.oauth2.initTokenClient({
        client_id: CFG.googleClientId, scope: SCOPES,
        callback: async (resp) => {
          if (resp.error) { $("gMsg").textContent = "沒有完成授權。"; return; }
          const acct = { access_token: resp.access_token, exp: Date.now() + (resp.expires_in - 60) * 1000, email: "" };
          try { acct.email = (await gapi(acct, "https://gmail.googleapis.com/gmail/v1/users/me/profile")).emailAddress; }
          catch { $("gMsg").textContent = "授權成功，但讀不到這個帳號的信箱。"; return; }
          accounts = [...accounts.filter((a) => a.email !== acct.email), acct];
          if (!known.includes(acct.email)) known.push(acct.email);
          saveAccounts(); $("gMsg").textContent = `已連接 ${acct.email}`; setBtn(); refreshGoogle();
        },
      });
      // 新增帳號時讓使用者挑帳號；重新連接時直接帶入該信箱
      tokenClient.requestAccessToken(hint ? { prompt: "", hint } : { prompt: "select_account consent" });
    } catch (err) { $("gMsg").textContent = err.message; }
  }
  $("googleBtn").addEventListener("click", () => { $("gMsg").textContent = ""; renderGoogleDialog(); open("dlgGoogle"); });
  $("gAdd").addEventListener("click", () => connect());
  $("gList").addEventListener("click", (e) => {
    const c = e.target.dataset.gConnect; if (c) return connect(c);
    const r = e.target.dataset.gRemove; if (!r) return;
    accounts = accounts.filter((a) => a.email !== r); known = known.filter((x) => x !== r);
    saveAccounts(); setBtn();
    if (!live().length) { state.events = null; renderAgenda(); } else refreshGoogle();
  });
  // 舊版只存一組 token 的，直接清掉
  try { sessionStorage.removeItem("jarvis.gtoken"); } catch {}

  /* ---------- boot ---------- */
  setBtn();
  renderSvc();
  renderPeople();
  renderMoney();
  refreshGoogle();
  setInterval(renderAgenda, 60000);                 // 「下一個行程」高亮跟著時間走
  setInterval(refreshGoogle, 5 * 60000);            // 每 5 分鐘更新 Gmail 與日曆
})();
