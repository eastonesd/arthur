// 日日・桌面小工具（Scriptable 用）— 一週檢視，週日為第一天
// 在日日按「複製小工具」會自動帶入你自己的鑰匙，貼進 Scriptable 的新腳本即可。
const KEY = "__KEY__";
const API = "https://kocyedkngpxckixtudku.supabase.co/functions/v1/cal-widget?k=" + KEY;
const OPEN = "https://eastonesd.github.io/arthur/cal/";
const C = { bg: new Color("#0b1022"), ink: new Color("#eef1ff"), mute: new Color("#98a3c7"), line: new Color("#a0b4ff", 0.16),
  dong: "#ff5a6e", ping: "#a98bff", both: "#ffc400", sun: new Color("#ff8a9a"), sat: new Color("#7fb2ff") };
const WD = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"];

async function load() {
  try { const r = new Request(API); r.timeoutInterval = 15; const j = await r.loadJSON(); if (j.events) { Keychain.set("riri-cache", JSON.stringify(j)); return j; } } catch (e) {}
  try { return JSON.parse(Keychain.get("riri-cache")); } catch (e) { return null; }
}
const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

async function build() {
  const fam = config.widgetFamily || "medium";
  const large = fam === "large", small = fam === "small";
  const d = await load();
  const w = new ListWidget();
  w.backgroundColor = C.bg; w.url = OPEN; w.setPadding(10, 8, 6, 8);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  if (!d) { const e = w.addText("日日：連不上，稍後再試"); e.font = Font.systemFont(12); e.textColor = C.mute; return w; }

  const today = d.today, week = d.week || addDays(today, -new Date(today + "T00:00:00Z").getUTCDay());
  // 標題：月份
  const head = w.addStack(); head.setPadding(0, 8, 0, 8); head.centerAlignContent();
  const mo = head.addText(`${+today.slice(5, 7)}月`); mo.font = Font.boldSystemFont(small ? 13 : 15); mo.textColor = C.ink;
  head.addSpacer(6);
  const nm = head.addText("日日"); nm.font = Font.mediumSystemFont(11); nm.textColor = new Color(C.both);
  head.addSpacer();
  w.addSpacer(small ? 3 : 4);

  const days = small ? [0, 1, 2].map((i) => addDays(today, i)) : [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(week, i));
  // 依手機寬度算出小工具寬，讓七欄剛好鋪滿（中、大尺寸約為螢幕寬 87%）
  const sw = Math.min(Device.screenSize().width, Device.screenSize().height);
  const W = small ? sw * 0.42 : sw * 0.87, GAP = 2, n = days.length;
  const colW = Math.floor((W - 16 - GAP * (n - 1)) / n), maxChips = large ? 10 : 4;
  const row = w.addStack(); row.layoutHorizontally(); row.topAlignContent();
  row.addSpacer();
  for (const day of days) {
    const col = row.addStack(); col.layoutVertically(); col.size = new Size(colW, 0); col.spacing = 2;
    const dow = new Date(day + "T00:00:00Z").getUTCDay();
    // 週幾
    const h1 = col.addStack(); h1.addSpacer(); const t1 = h1.addText(WD[dow]); t1.font = Font.mediumSystemFont(9); t1.textColor = C.mute; h1.addSpacer();
    // 日期（今天用金色圓圈）
    const h2 = col.addStack(); h2.addSpacer();
    const num = h2.addStack(); num.size = new Size(20, 20); num.cornerRadius = 10; num.centerAlignContent();
    if (day === today) num.backgroundColor = new Color(C.both);
    const t2 = num.addText(String(+day.slice(8, 10))); t2.font = Font.semiboldSystemFont(12);
    t2.textColor = day === today ? new Color("#1a1a2e") : dow === 0 ? C.sun : dow === 6 ? C.sat : C.ink;
    h2.addSpacer();
    // 行程小標籤
    const evs = d.events.filter((e) => e.day === day || (e.endDay && e.day < day && e.endDay >= day));
    for (const e of evs.slice(0, maxChips)) {
      const chip = col.addStack(); chip.size = new Size(colW, large ? 17 : 15); chip.cornerRadius = 4; chip.centerAlignContent(); chip.setPadding(0, 2, 0, 2);
      chip.backgroundColor = new Color(C[e.who] || C.both, 0.18);
      const tx = chip.addText(large && e.time ? `${e.time} ${e.title}` : e.title);
      tx.font = Font.semiboldSystemFont(large ? 10 : 9.5); tx.textColor = new Color(C[e.who] || C.both); tx.lineLimit = 1; tx.minimumScaleFactor = 0.7;
    }
    if (evs.length > maxChips) { const more = col.addText(`+${evs.length - maxChips}`); more.font = Font.systemFont(9); more.textColor = C.mute; more.centerAlignText(); }
    if (day !== days[days.length - 1]) row.addSpacer(GAP);
  }
  row.addSpacer();
  w.addSpacer();
  return w;
}

const widget = await build();
if (config.runsInWidget) Script.setWidget(widget); else await widget.presentMedium();
Script.complete();
