/* 亞瑟佈景主題（115/12/10）：黑金（預設，配 EASTONE 桌布）／藍金（原本的電光藍）。
   作法：不改各頁的配色碼，載入時把「藍色系」換成金色、深藍底換成暖炭黑、原本的電光金換成香檳金；
   綠（漲）紅（跌）等功能色不動。CSS、行內樣式、SVG 屬性與 canvas 畫的顏色都會一起換。
   切換：setArthurTheme("gold" | "blue")，存在這台裝置的 localStorage。 */
(function () {
  const KEY = "arthur-theme";
  let t = null; try { t = localStorage.getItem(KEY); } catch {}
  if (t !== "blue") t = "gold";
  const root = document.documentElement;
  root.dataset.theme = t;
  window.ARTHUR_THEME = t;
  window.setArthurTheme = (v) => { try { localStorage.setItem(KEY, v); } catch {} location.reload(); };
  window.toggleArthurTheme = () => window.setArthurTheme(t === "gold" ? "blue" : "gold");
  if (t !== "gold") return;
  // 瀏覽器自動填入帳密時會把輸入框塗成淺藍白底：改成黑金（115/12/10）
  const af = document.createElement("style");
  af.textContent = "input:-webkit-autofill,input:-webkit-autofill:hover,input:-webkit-autofill:focus,textarea:-webkit-autofill,select:-webkit-autofill{-webkit-box-shadow:0 0 0 1000px #2E2E2E inset!important;box-shadow:0 0 0 1000px #2E2E2E inset!important;-webkit-text-fill-color:#DDDDDD!important;caret-color:#D0B172;transition:background-color 9999s}";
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
  function fixSheets() { for (const s of document.styleSheets) { if (done.has(s)) continue; let rs; try { rs = s.cssRules; } catch { continue; } if (!rs.length && s.ownerNode && s.ownerNode.nodeName === "LINK") continue; walk(rs); done.add(s); } }
  document.addEventListener("load", (e) => { if (e.target && e.target.nodeName === "LINK") fixSheets(); }, true);
  const ATTR = { fill: "generic", stroke: "border", "stop-color": "generic", color: "text" };
  function fixEl(el) {
    if (el.nodeType !== 1) return;
    if (el.hasAttribute("style")) fixStyle(el.style);
    for (const a in ATTR) { const v = el.getAttribute(a); if (v) { const n = conv(v, ATTR[a]); if (n !== v) el.setAttribute(a, n); } }
  }
  function fixTree(n) { fixEl(n); if (n.querySelectorAll) n.querySelectorAll("[style],[fill],[stroke],[stop-color]").forEach(fixEl); }

  // 115/12/11：原本等 DOMContentLoaded（要等所有外部程式庫下載完）才顯示，手機上開很慢。
  // 改成：body 一出現就換色、顯示；之後新加的元素與樣式表交給 MutationObserver。
  root.style.visibility = "hidden";                         // 先遮住，換好色再顯示，避免閃一下藍
  let shown = false, mo = null;
  const show = () => { if (shown) return; shown = true; root.style.visibility = ""; };
  setTimeout(show, 600);
  function start() {
    fixSheets(); fixTree(document.body);
    const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = "#1A1A1A";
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
