// RIRI_CORE ── 日日・Scriptable 小工具本體（115/12/10 黑金版）
// 由 Scriptable 裡的「載入器」每次從網路抓來執行，所以這裡改了，手機上的小工具就跟著換，不用重貼。
// 小：今天（星期、大日期、接下來的行程）　中：這一週　大：整個月（這週展開看標題，其他週用色條）
const API = "https://kocyedkngpxckixtudku.supabase.co/functions/v1/cal-widget?k=" + KEY;
const OPEN = "https://eastonesd.github.io/arthur/cal/";
const C = {
  bg: new Color("#1A1A1A"), ink: new Color("#DDDDDD"), mute: new Color("#8A8A8A"), dim: new Color("#5C5C5C"),
  gold: new Color("#D0B172"), line: new Color("#2E2E2E"), onGold: new Color("#1A1A1A"),
  sun: new Color("#EC8A76"), sat: new Color("#C9B38A"),
  dong: "#EC8A76", ping: "#C8B6F0", both: "#F4CE78",   // 東逵玫瑰銅、以萍淡紫、一起亮金（跟電腦版小工具同一套）
};
const WD = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"];
const WDL = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
const fam = config.widgetFamily || "medium";
const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dowOf = (iso) => new Date(iso + "T00:00:00Z").getUTCDay();
const pc = (who, a) => new Color(C[who] || C.both, a ?? 1);
const onDay = (d, day) => d.events.filter((e) => e.day === day || (e.endDay && e.day < day && e.endDay >= day));

async function load(month) {
  const ck = "riri-cache" + (month ? "-m" : "");
  try { const r = new Request(API + (month ? "&range=month" : "")); r.timeoutInterval = 15; const j = await r.loadJSON(); if (j.events) { Keychain.set(ck, JSON.stringify(j)); return j; } } catch (e) {}
  try { return JSON.parse(Keychain.get(ck)); } catch (e) { return null; }
}
function txt(st, s, font, color) { const t = st.addText(s); t.font = font; t.textColor = color; return t; }
const W0 = () => { const s = Device.screenSize(); return Math.min(s.width, s.height); };

// ── 小：今天 ─────────────────────────────────────────
function small(w, d) {
  const today = d.today, nowM = +d.now.slice(0, 2) * 60 + +d.now.slice(3, 5);
  txt(w, WDL[dowOf(today)], Font.boldSystemFont(13), C.ink);
  txt(w, String(+today.slice(8, 10)), Font.lightSystemFont(42), C.ink);
  w.addSpacer(4);
  const m = (e) => (e.time ? +e.time.slice(0, 2) * 60 + +e.time.slice(3, 5) : -1);
  let list = onDay(d, today).filter((e) => !e.time || m(e) >= nowM - 30), label = "";
  if (!list.length) { const tm = addDays(today, 1); list = onDay(d, tm); label = list.length ? "明天" : ""; }
  if (!list.length) { txt(w, "接下來已沒有行事。", Font.systemFont(12), C.mute); return; }
  if (label) { txt(w, label, Font.mediumSystemFont(10), C.gold); w.addSpacer(2); }
  for (const e of list.slice(0, 3)) {
    const r = w.addStack(); r.centerAlignContent(); r.spacing = 5;
    const dot = r.addStack(); dot.size = new Size(3, 14); dot.cornerRadius = 1.5; dot.backgroundColor = pc(e.who);
    const t = txt(r, (e.time ? e.time + " " : "") + e.title, Font.mediumSystemFont(12), C.ink); t.lineLimit = 1; t.minimumScaleFactor = 0.8;
    w.addSpacer(3);
  }
  if (list.length > 3) txt(w, `還有 ${list.length - 3} 項`, Font.systemFont(10), C.mute);
}

// ── 中：這一週 ───────────────────────────────────────
function header(w, d, plus) {
  const head = w.addStack(); head.centerAlignContent(); head.setPadding(0, 6, 0, 6);
  txt(head, `${+d.today.slice(5, 7)}月`, Font.boldSystemFont(17), C.ink);
  head.addSpacer(7);
  txt(head, "日日", Font.mediumSystemFont(12), C.gold);
  head.addSpacer();
  if (plus) txt(head, "＋", Font.mediumSystemFont(18), C.gold);
}
function weekCols(parent, d, days, colW, chips, chipH, todayStyle) {
  const row = parent.addStack(); row.layoutHorizontally(); row.topAlignContent();
  days.forEach((day, i) => {
    const col = row.addStack(); col.layoutVertically(); col.size = new Size(colW, 0); col.spacing = 2;
    const dow = dowOf(day);
    const h1 = col.addStack(); h1.addSpacer(); txt(h1, WD[dow], Font.mediumSystemFont(9), C.mute); h1.addSpacer();
    const h2 = col.addStack(); h2.addSpacer(); dayNum(h2, d, day, todayStyle); h2.addSpacer();
    const evs = onDay(d, day);
    for (const e of evs.slice(0, chips)) chip(col, e, colW, chipH);
    if (evs.length > chips) { const m = col.addStack(); m.addSpacer(); txt(m, `+${evs.length - chips}`, Font.systemFont(9), C.mute); m.addSpacer(); }
    if (i < days.length - 1) row.addSpacer(2);
  });
}
function dayNum(st, d, day, size, faded) {
  const dow = dowOf(day), isT = day === d.today, n = st.addStack();
  n.size = new Size(size || 20, size || 20); n.cornerRadius = (size || 20) / 2; n.centerAlignContent();
  if (isT) n.backgroundColor = C.gold;
  const c = isT ? C.onGold : dow === 0 ? C.sun : dow === 6 ? C.sat : C.ink;
  const t = txt(n, String(+day.slice(8, 10)), Font.semiboldSystemFont(size ? size * 0.6 : 12), c);
  if (faded && !isT) t.textOpacity = 0.35;
}
function chip(col, e, colW, h) {
  const c = col.addStack(); c.size = new Size(colW, h); c.cornerRadius = 4; c.centerAlignContent(); c.setPadding(0, 2, 0, 2);
  c.backgroundColor = pc(e.who, 0.16);
  const t = txt(c, e.title, Font.semiboldSystemFont(h > 15 ? 10 : 9.5), pc(e.who)); t.lineLimit = 1; t.minimumScaleFactor = 0.7;
}
function medium(w, d) {
  header(w, d); w.addSpacer(5);
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(d.week, i));
  const colW = Math.floor((W0() * 0.87 - 16 - 12) / 7);
  const wrap = w.addStack(); wrap.addSpacer(); weekCols(wrap, d, days, colW, 4, 15); wrap.addSpacer();
}

// ── 大：整個月 ───────────────────────────────────────
function large(w, d) {
  header(w, d, true); w.addSpacer(5);
  const colW = Math.floor((W0() * 0.87 - 16 - 12) / 7);
  const mo = d.today.slice(0, 7), grid = d.grid || d.week;
  // 週幾列
  const wd = w.addStack(); wd.addSpacer();
  WD.forEach((s, i) => { const c = wd.addStack(); c.size = new Size(colW, 14); c.centerAlignContent(); txt(c, s, Font.mediumSystemFont(9), i === 0 ? C.sun : i === 6 ? C.sat : C.mute); if (i < 6) wd.addSpacer(2); });
  wd.addSpacer();
  const weeks = [];
  for (let i = 0; i < 6; i++) { const s = addDays(grid, i * 7); if (i === 5 && s.slice(0, 7) !== mo) break; weeks.push(s); }
  for (const ws of weeks) {
    const sep = w.addStack(); sep.size = new Size(0, 1); sep.backgroundColor = C.line; sep.addSpacer();
    w.addSpacer(2);
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(ws, i));
    const thisWeek = days.includes(d.today);
    const row = w.addStack(); row.addSpacer();
    days.forEach((day, i) => {
      const col = row.addStack(); col.layoutVertically(); col.size = new Size(colW, 0); col.spacing = 2;
      const h = col.addStack(); h.addSpacer(); dayNum(h, d, day, 18, day.slice(0, 7) !== mo); h.addSpacer();
      const evs = onDay(d, day);
      if (thisWeek) { for (const e of evs.slice(0, 3)) chip(col, e, colW, 14); if (evs.length > 3) { const m = col.addStack(); m.addSpacer(); txt(m, `+${evs.length - 3}`, Font.systemFont(8), C.mute); m.addSpacer(); } }
      else for (const e of evs.slice(0, 3)) { const b = col.addStack(); b.size = new Size(colW - 4, 3); b.cornerRadius = 1.5; b.backgroundColor = pc(e.who, day.slice(0, 7) !== mo ? 0.35 : 0.9); }
      if (i < 6) row.addSpacer(2);
    });
    row.addSpacer();
    w.addSpacer(thisWeek ? 3 : 2);
  }
}

const d = await load(fam === "large");
const w = new ListWidget();
w.backgroundColor = C.bg; w.url = OPEN; w.setPadding(fam === "small" ? 14 : 10, fam === "small" ? 14 : 8, 8, 8);
w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
if (!d) txt(w, "日日：連不上，稍後再試", Font.systemFont(12), C.mute);
else { if (fam === "small") small(w, d); else if (fam === "large") large(w, d); else medium(w, d); w.addSpacer(); }
if (config.runsInWidget) Script.setWidget(w);
else if (fam === "small") await w.presentSmall(); else if (fam === "large") await w.presentLarge(); else await w.presentMedium();
Script.complete();
