// 日日・桌面小工具（Scriptable 用）
// 在日日按「複製小工具」會自動帶入你自己的鑰匙，貼進 Scriptable 的新腳本即可。
const KEY = "__KEY__";
const API = "https://kocyedkngpxckixtudku.supabase.co/functions/v1/cal-widget?k=" + KEY;
const OPEN = "https://eastonesd.github.io/arthur/cal/";
const C = { bg: new Color("#0b1022"), panel: new Color("#141b36"), ink: new Color("#eef1ff"), mute: new Color("#98a3c7"),
  dong: new Color("#ff5a6e"), ping: new Color("#a98bff"), both: new Color("#ffc400") };
const WD = "日一二三四五六";

async function load() {
  try { const r = new Request(API); r.timeoutInterval = 15; const j = await r.loadJSON(); if (j.events) { Keychain.set("riri-cache", JSON.stringify(j)); return j; } } catch (e) {}
  try { return JSON.parse(Keychain.get("riri-cache")); } catch (e) { return null; }
}
const mins = (t) => (t ? +t.slice(0, 2) * 60 + +t.slice(3, 5) : -1);

async function build() {
  const fam = config.widgetFamily || "medium";
  const max = fam === "small" ? 3 : fam === "large" ? 9 : 4;
  const d = await load();
  const w = new ListWidget();
  w.backgroundColor = C.bg; w.url = OPEN; w.setPadding(12, 14, 12, 14);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  const now = new Date(), today = d ? d.today : "", nowM = now.getHours() * 60 + now.getMinutes();

  const head = w.addStack(); head.centerAlignContent();
  const t1 = head.addText("日日"); t1.font = Font.boldSystemFont(15); t1.textColor = C.both;
  head.addSpacer(6);
  const t2 = head.addText(`${now.getMonth() + 1}/${now.getDate()} 週${WD[now.getDay()]}`); t2.font = Font.mediumSystemFont(12); t2.textColor = C.mute;
  head.addSpacer();
  w.addSpacer(8);

  if (!d) { const e = w.addText("連不上，稍後再試"); e.font = Font.systemFont(12); e.textColor = C.mute; return w; }
  // 還沒結束的行程：今天（還沒過的）＋之後兩天
  const list = d.events.filter((e) => e.day > today || mins(e.end || e.time) < 0 || mins(e.end || e.time) >= nowM - 5);
  if (!list.length) { const e = w.addText("接下來沒有安排 ☁️"); e.font = Font.systemFont(13); e.textColor = C.mute; w.addSpacer(); return w; }

  let lastDay = "";
  for (const e of list.slice(0, max)) {
    if (e.day !== today && e.day !== lastDay && fam !== "small") {
      const dd = new Date(e.day + "T00:00:00"), lbl = w.addText(`${dd.getMonth() + 1}/${dd.getDate()} 週${WD[dd.getDay()]}`);
      lbl.font = Font.semiboldSystemFont(10); lbl.textColor = C.mute; w.addSpacer(2);
    }
    lastDay = e.day;
    const row = w.addStack(); row.centerAlignContent(); row.spacing = 6;
    const bar = row.addStack(); bar.size = new Size(3, fam === "small" ? 14 : 18); bar.backgroundColor = C[e.who] || C.both; bar.cornerRadius = 2;
    const tm = row.addText(e.time || "整天"); tm.font = Font.boldMonospacedSystemFont(fam === "small" ? 11 : 12); tm.textColor = C[e.who] || C.both;
    const tt = row.addText(e.title + (e.place && fam === "large" ? `・${e.place}` : "")); tt.font = Font.mediumSystemFont(fam === "small" ? 11 : 13); tt.textColor = C.ink; tt.lineLimit = 1;
    if (e.ride && fam !== "small") { row.addSpacer(); const tg = row.addText("接送"); tg.font = Font.semiboldSystemFont(10); tg.textColor = C.both; }
    w.addSpacer(fam === "small" ? 3 : 5);
  }
  w.addSpacer();
  return w;
}

const widget = await build();
if (config.runsInWidget) Script.setWidget(widget); else await widget.presentMedium();
Script.complete();
