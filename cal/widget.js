// 日日・桌面小工具（Scriptable 用）載入器 — 115/12/10 起
// 小、中、大三種尺寸都用這一個腳本。小工具本體放在網路上，之後改顏色、改版面都會自動更新，不用再重貼。
// 在日日按「複製小工具」會自動帶入你自己的鑰匙，貼進 Scriptable 的新腳本即可（舊的那支直接整個換掉）。
const KEY = "__KEY__";
const SRC = "https://eastonesd.github.io/arthur/cal/widget-core.js";
const fm = FileManager.local(), path = fm.joinPath(fm.documentsDirectory(), "riri-core.js");
let code = null;
try { const r = new Request(SRC + "?t=" + Date.now()); r.timeoutInterval = 10; const s = await r.loadString(); if (s && s.includes("RIRI_CORE")) { code = s; fm.writeString(path, s); } } catch (e) {}
if (!code && fm.fileExists(path)) code = fm.readString(path);   // 沒網路時用上次抓到的那份
if (!code) { const w = new ListWidget(); w.backgroundColor = new Color("#1A1A1A"); const t = w.addText("日日：第一次需要連上網路"); t.textColor = new Color("#8A8A8A"); t.font = Font.systemFont(12); Script.setWidget(w); Script.complete(); }
else await new Function("KEY", "return (async () => {\n" + code + "\n})();")(KEY);
