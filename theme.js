/* 亞瑟佈景主題（115/12/10）：黑金（預設，配 EASTONE 桌布）／藍金（原本的電光藍）／淺色（115/12/12，象牙白皮革＋深香檳金，跟助理台淺色同一套）。
   作法：不改各頁的配色碼，載入時把「藍色系」換成金色、深藍底換成暖炭黑、原本的電光金換成香檳金；
   綠（漲）紅（跌）等功能色不動。CSS、行內樣式、SVG 屬性與 canvas 畫的顏色都會一起換。
   切換：setArthurTheme("gold" | "light" | "auto" | "blue")，存在這台裝置的 localStorage；auto＝跟著 iPhone 深淺色。 */
(function () {
  const KEY = "arthur-theme";
  let t = null; try { t = localStorage.getItem(KEY); } catch {}
  if (!["blue", "light", "auto"].includes(t)) t = "gold";
  const pick = t;
  if (t === "auto") t = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "gold";
  const LIGHT = t === "light";
  const root = document.documentElement;
  root.dataset.theme = t;
  window.ARTHUR_THEME = t; window.ARTHUR_THEME_PICK = pick;
  window.setArthurTheme = (v) => { try { localStorage.setItem(KEY, v); } catch {} location.reload(); };
  // 切換順序：深色（黑金）→ 淺色 → 跟隨系統 → 深色；藍金只在電腦版首頁切
  window.toggleArthurTheme = () => window.setArthurTheme({ gold: "light", light: "auto", auto: "gold", blue: "gold" }[pick] || "gold");
  window.ARTHUR_THEME_NAME = { gold: "深色", light: "淺色", auto: "跟隨系統", blue: "藍金" }[pick];
  if (pick === "auto") matchMedia("(prefers-color-scheme: light)").addEventListener?.("change", () => location.reload());
  if (t === "blue") return;
  // 瀏覽器自動填入帳密時會把輸入框塗成淺藍白底：改成黑金（115/12/10）
  const af = document.createElement("style");
  af.textContent = LIGHT ? "input:-webkit-autofill,input:-webkit-autofill:hover,input:-webkit-autofill:focus{-webkit-box-shadow:0 0 0 1000px #fffdf8 inset!important;-webkit-text-fill-color:#1f1b14!important}" : "input:-webkit-autofill,input:-webkit-autofill:hover,input:-webkit-autofill:focus,textarea:-webkit-autofill,select:-webkit-autofill{-webkit-box-shadow:0 0 0 1000px #2E2E2E inset!important;box-shadow:0 0 0 1000px #2E2E2E inset!important;-webkit-text-fill-color:#DDDDDD!important;caret-color:#D0B172;transition:background-color 9999s}";
  (document.head || document.documentElement).appendChild(af);

  function toHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let h = 0, s = 0;
    if (mx !== mn) { const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
    return [h, s, l];
  }
  function toRgb(h, s, l) {
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0), f(8), f(4)].map((x) => Math.round(x * 255));
  }
  // 第五版（115/12/10）：底色 #1A1A1A、格子 #2E2E2E、主文字 #DDD／次要灰 #5C5C5C、
  // 細框線用金色、光暈全部拿掉（透明），重點仍是金色。依「這個顏色用在哪裡」決定換成什麼。
  const ACC = [208, 177, 114], CHAMP = [221, 192, 126];
  function map(r, g, b, a, ctx) {
    const [h, s, l] = toHsl(r, g, b);
    const blue = s >= .04 && h >= 175 && h <= 240,   // 240° 以上的紫（以萍的紫色標記）不動
          gold = h >= 28 && h <= 56 && s > .6 && l > .4;
    if (LIGHT) return mapLight(r, g, b, a, ctx, h, s, l, blue, gold);
    if (!blue && !gold) return [r, g, b, a];                   // 綠漲紅跌、黑白灰：不動
    if (ctx === "shadow") return [0, 0, 0, 0];                  // 光暈 → 透明
    if (blue && l < .3) { if (window.THEME_KEEP_DEPTH) { const g = Math.round(l * 255 * .9 + 6); return [g, g, g, a]; } return [26, 26, 26, a]; }   // 日日：保留面板深淺層次                 // 深藍底 → #1A1A1A
    if (ctx === "bggrad") return a < .45 ? [0, 0, 0, 0] : [...(gold ? CHAMP : ACC), a];   // 漸層光暈、背景網格 → 透明；進度條等實色 → 金
    if (ctx === "bg") return a < .45 ? [46, 46, 46, 1] : [...(gold ? CHAMP : ACC), a];   // 淡色底塊 → #2E2E2E 格子
    if (ctx === "border") return [...(gold ? CHAMP : ACC), a];  // 細框線 → 金
    if (gold) return [...CHAMP, a];
    if (l > .74) return ctx === "generic" ? [255, 255, 255, a] : [221, 221, 221, a];   // 淡藍字 → #DDD（星星維持白）
    if (s < .4) return [92, 92, 92, a];                         // 灰藍字 → #5C5C5C
    if (ctx === "text") return [...ACC, a];
    if (a < .25) return [0, 0, 0, 0];                           // 其他淡淡的藍色光 → 透明
    return [...ACC, a];                                         // 電光藍重點 → 金
  }
  // 淺色：深底 → 象牙白、淺字 → 深墨、藍與金的重點 → 深香檳金；紅綠紫只壓深一點，白底上才看得清楚
  const hsl = (h, s, l, a) => [...toRgb(h, s, l), a];
  function mapLight(r, g, b, a, ctx, h, s, l, blue, gold) {
    const neutral = s < .12 || (blue && s < .4) || l > .88 || l < .1;   // 很淡或很深的米白、近黑也當中性色
    if (ctx === "shadow") return [70, 52, 20, Math.min(a, .10)];
    if (!blue && !gold && !neutral) return l > .45 ? hsl(h, s, .42, a) : [r, g, b, a];
    const accent = gold || (blue && s >= .4 && l >= .3);
    if (accent) {
      if (ctx === "bg" || ctx === "bggrad") return a < .45 ? (ctx === "bggrad" ? [0, 0, 0, 0] : [176, 138, 64, Math.min(.16, a)]) : [201, 163, 90, a];
      if (ctx === "border") return [150, 116, 52, Math.min(1, a * .8 + .1)];
      return l > .8 ? [120, 92, 36, a] : [138, 106, 42, a];          // 字、圖示、線條
    }
    // 黑白灰與深藍
    if (ctx === "bg" || ctx === "bggrad") {
      if (l < .4) return a < .45 && ctx === "bggrad" ? [0, 0, 0, 0] : hsl(40, .38, .955 - l * .18, a);   // 深色底塊 → 象牙白（越深的層次越米）
      return a < .45 ? [140, 108, 50, a * .35] : hsl(40, .30, .985, a);
    }
    if (ctx === "border") return l < .4 ? [140, 108, 50, .18] : [140, 108, 50, Math.min(.35, a * .5)];
    if (l > .55) return hsl(38, .18, .10 + (1 - l) * .55, a);       // 淺字 → 深墨（越淡的字越灰）
    if (l < .3) return ctx === "text" ? [r, g, b, a] : hsl(40, .30, .93, a);   // 金色按鈕上的深字不動
    return hsl(38, .12, .42, a);                                   // 中間灰 → 暖灰
  }
  function ctxOf(p) {
    if (/shadow|^filter/.test(p)) return "shadow";
    if (/^background|^--.*(bg|panel|soft|fill)/.test(p)) return "bg";
    if (/border|outline|stroke|column-rule|^--.*(line|border)/.test(p)) return "border";
    if (p === "color" || /caret|^--.*(fg|muted|text|ink)/.test(p)) return "text";
    return "generic";
  }
  const RGB = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+%?))?\s*\)/g, HEX = /#([0-9a-f]{6}|[0-9a-f]{3})\b/gi;
  const out = (c) => c[3] >= 1 ? `rgb(${c[0]}, ${c[1]}, ${c[2]})` : `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${+c[3].toFixed(3)})`;
  function conv(v, ctx = "generic") {
    if (typeof v !== "string" || !/rgb|#/i.test(v)) return v;
    return v.replace(RGB, (m, r, g, b, a) => {
      const al = a == null ? 1 : a.endsWith("%") ? parseFloat(a) / 100 : +a;
      const c = map(+r, +g, +b, al, ctx); return c[0] === +r && c[1] === +g && c[2] === +b && c[3] === al ? m : out(c);
    }).replace(HEX, (m, x) => { if (x.length === 3) x = x.replace(/./g, "$&$&");
      const r = parseInt(x.slice(0, 2), 16), g = parseInt(x.slice(2, 4), 16), b = parseInt(x.slice(4, 6), 16);
      const c = map(r, g, b, 1, ctx); return c[0] === r && c[1] === g && c[2] === b && c[3] === 1 ? m : out(c);
    });
  }
  window.arthurColor = conv;

  // canvas（星空、核心光圈、雷達）
  try {
    const P = CanvasRenderingContext2D.prototype;
    for (const [k, c] of [["fillStyle", "generic"], ["strokeStyle", "border"], ["shadowColor", "shadow"]]) {
      const d = Object.getOwnPropertyDescriptor(P, k);
      Object.defineProperty(P, k, { configurable: true, get() { return d.get.call(this); }, set(v) { d.set.call(this, conv(v, c)); } });
    }
    const add = CanvasGradient.prototype.addColorStop;
    CanvasGradient.prototype.addColorStop = function (o, c) { return add.call(this, o, conv(c)); };
  } catch {}

  // 樣式表、行內樣式、SVG 顏色屬性
  function fixStyle(st) {
    for (let i = 0; i < st.length; i++) { const p = st[i], v = st.getPropertyValue(p); let c = ctxOf(p); if (c === "bg" && /gradient/.test(v)) c = "bggrad"; const n = conv(v, c);
      if (n !== v) st.setProperty(p, n, st.getPropertyPriority(p)); }
  }
  function walk(rules) { for (const r of rules) { if (r.style) fixStyle(r.style); if (r.cssRules) walk(r.cssRules); } }
  const done = new WeakSet();
  function fixSheets() { for (const s of document.styleSheets) { if (done.has(s)) continue; if (LIGHT && s.ownerNode && s.ownerNode.id === "auroraCss") { done.add(s); continue; } /* 極光登入維持夜色 */ let rs; try { rs = s.cssRules; } catch { continue; } if (!rs.length && s.ownerNode && s.ownerNode.nodeName === "LINK") continue; walk(rs); done.add(s); } }
  document.addEventListener("load", (e) => { if (e.target && e.target.nodeName === "LINK") fixSheets(); }, true);
  const ATTR = { fill: "generic", stroke: "border", "stop-color": "generic", color: "text" };
  function fixEl(el) {
    if (el.nodeType !== 1) return;
    if (el.hasAttribute("style")) fixStyle(el.style);
    for (const a in ATTR) { const v = el.getAttribute(a); if (v) { const n = conv(v, ATTR[a]); if (n !== v) el.setAttribute(a, n); } }
  }
  function fixTree(n) { if (LIGHT && n.closest && n.closest("#aurora")) return; fixEl(n); if (n.querySelectorAll) n.querySelectorAll("[style],[fill],[stroke],[stop-color]").forEach(fixEl); }

  // 115/12/11：原本等 DOMContentLoaded（要等所有外部程式庫下載完）才顯示，手機上開很慢。
  // 改成：body 一出現就換色、顯示；之後新加的元素與樣式表交給 MutationObserver。
  root.style.visibility = "hidden";                         // 先遮住，換好色再顯示，避免閃一下藍
  let shown = false, mo = null;
  const show = () => { if (shown) return; shown = true; root.style.visibility = ""; };
  setTimeout(show, 600);
  function start() {
    fixSheets(); fixTree(document.body);
    const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = LIGHT ? "#f5f1e8" : "#1A1A1A";
    show();
    if (mo) return;
    mo = new MutationObserver((ms) => { for (const m of ms) {
      if (m.type === "attributes") fixEl(m.target); else m.addedNodes.forEach(fixTree);
      if ([...m.addedNodes].some((n) => n.nodeName === "STYLE" || n.nodeName === "LINK")) fixSheets();
    } mo.takeRecords(); });   // 丟掉自己改色造成的記錄，避免來回觸發
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "fill", "stroke"] });
  }
  (function wait() { if (document.body && document.body.firstElementChild) start(); else requestAnimationFrame(wait); })();
  document.addEventListener("DOMContentLoaded", () => { fixSheets(); fixTree(document.body); });
  addEventListener("load", fixSheets);
})();
