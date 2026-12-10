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
  const memo = new Map();
  // 第二版（115/12/10）：只有「重點」用金色；底色、文字、細框線都改成中性的黑白灰，避免整片偏黃
  function map(r, g, b, a) {
    const key = r + "," + g + "," + b + "," + (a < .45 ? 0 : 1); if (memo.has(key)) return memo.get(key);
    const [h, s, l] = toHsl(r, g, b); let out = [r, g, b];
    if (s >= .04 && h >= 170 && h <= 260) {                       // 藍色系
      if (l < .3) out = toRgb(40, .04, l * .9);                    // 深藍底 → 中性炭黑
      else if (l > .74 || s < .4) out = toRgb(40, .03, l);         // 淡藍字、灰藍字 → 白／灰
      else if (a < .45) out = toRgb(40, .06, Math.min(l, .62));    // 淡淡的藍色框線、光暈 → 淡灰
      else out = toRgb(40, .5, l * .97);                           // 電光藍重點 → 金
    } else if (h >= 28 && h <= 56 && s > .6 && l > .4) {          // 原本的電光金 → 香檳金
      out = toRgb(42, .58, Math.max(l, .68));
    }
    memo.set(key, out); return out;
  }
  const RGB = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+%?))?/g, HEX = /#([0-9a-f]{6}|[0-9a-f]{3})\b/gi;
  function conv(v) {
    if (typeof v !== "string" || !/rgb|#/i.test(v)) return v;
    return v.replace(RGB, (m, r, g, b, a) => { const al = a == null ? 1 : a.endsWith("%") ? parseFloat(a) / 100 : +a;
        return m.replace(/\(\s*\d+\s*,\s*\d+\s*,\s*\d+/, "(" + map(+r, +g, +b, al).join(",")); })
      .replace(HEX, (m, x) => { if (x.length === 3) x = x.replace(/./g, "$&$&");
        const c = map(parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16), 1);
        return "#" + c.map((n) => n.toString(16).padStart(2, "0")).join(""); });
  }
  window.arthurColor = conv;

  // canvas（星空、核心光圈、雷達）
  try {
    const P = CanvasRenderingContext2D.prototype;
    for (const k of ["fillStyle", "strokeStyle", "shadowColor"]) {
      const d = Object.getOwnPropertyDescriptor(P, k);
      Object.defineProperty(P, k, { configurable: true, get() { return d.get.call(this); }, set(v) { d.set.call(this, conv(v)); } });
    }
    const add = CanvasGradient.prototype.addColorStop;
    CanvasGradient.prototype.addColorStop = function (o, c) { return add.call(this, o, conv(c)); };
  } catch {}

  // 樣式表、行內樣式、SVG 顏色屬性
  function fixStyle(st) {
    for (let i = 0; i < st.length; i++) { const p = st[i], v = st.getPropertyValue(p), n = conv(v);
      if (n !== v) st.setProperty(p, n, st.getPropertyPriority(p)); }
  }
  function walk(rules) { for (const r of rules) { if (r.style) fixStyle(r.style); if (r.cssRules) walk(r.cssRules); } }
  const done = new WeakSet();
  function fixSheets() { for (const s of document.styleSheets) { if (done.has(s)) continue; let rs; try { rs = s.cssRules; } catch { continue; } walk(rs); done.add(s); } }
  const ATTR = ["fill", "stroke", "stop-color", "color"];
  function fixEl(el) {
    if (el.nodeType !== 1) return;
    if (el.hasAttribute("style")) fixStyle(el.style);
    for (const a of ATTR) { const v = el.getAttribute(a); if (v) { const n = conv(v); if (n !== v) el.setAttribute(a, n); } }
  }
  function fixTree(n) { fixEl(n); if (n.querySelectorAll) n.querySelectorAll("[style],[fill],[stroke],[stop-color]").forEach(fixEl); }

  root.style.visibility = "hidden";                         // 先遮住，換好色再顯示，避免閃一下藍
  const show = () => { root.style.visibility = ""; };
  setTimeout(show, 1500);
  document.addEventListener("DOMContentLoaded", () => {
    fixSheets(); fixTree(document.body);
    const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = conv(meta.content);
    show();
    const mo = new MutationObserver((ms) => { for (const m of ms) {
      if (m.type === "attributes") fixEl(m.target); else m.addedNodes.forEach(fixTree);
      if ([...m.addedNodes].some((n) => n.nodeName === "STYLE" || n.nodeName === "LINK")) fixSheets();
    } mo.takeRecords(); });   // 丟掉自己改色造成的記錄，避免來回觸發
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "fill", "stroke"] });
  });
  addEventListener("load", fixSheets);
})();
