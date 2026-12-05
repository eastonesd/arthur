/* 東石交易大腦 — 視覺特效層（只管好看，不碰資料）：開機畫面、動態背景、數字跳動閃光。
 * 系統設定「減少動態效果」時全部關閉。 */
"use strict";
(() => {
  const REDUCE = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (REDUCE) return;

  /* ── 1. 開機畫面：每個分頁只播一次，點一下可略過 ── */
  let seen = false;
  try { seen = sessionStorage.getItem("eastone-boot") === "1"; sessionStorage.setItem("eastone-boot", "1"); } catch (e) { /* 私密視窗 */ }
  if (!seen) {
    const lines = ["EASTONE BRAIN // 東石交易大腦", "載入事件紀錄……………… OK", "風控閘門 ×9 ……………… 待命",
      "模擬撮合引擎 …………… 上線", "神經核心 7 個代理人 … 連線", "下單通道 ………………… 封鎖（只做模擬）", "系統就緒。"];
    const boot = document.createElement("div");
    boot.id = "boot";
    boot.innerHTML = `<div class="boot-in"><div class="boot-logo">東石<span>大腦</span></div><pre id="bootLog"></pre><div class="boot-bar"><i></i></div></div>`;
    document.body.appendChild(boot);
    const log = boot.querySelector("#bootLog");
    let k = 0;
    const close = () => { boot.classList.add("out"); setTimeout(() => boot.remove(), 600); };
    const t = setInterval(() => {
      if (k < lines.length) { log.textContent += (k ? "\n" : "") + "› " + lines[k++]; }
      else { clearInterval(t); setTimeout(close, 350); }
    }, 230);
    boot.addEventListener("click", () => { clearInterval(t); close(); });
  }

  /* ── 2. 動態背景：透視網格地板＋漂浮粒子＋偶爾劃過的資料流星 ── */
  const cv = document.createElement("canvas");
  cv.id = "bgfx";
  document.body.prepend(cv);
  const g = cv.getContext("2d");
  let W = 0, H = 0;
  const dots = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), v: 0.00015 + Math.random() * 0.0004, r: Math.random() * 1.4 + .3, gold: Math.random() < .18 }));
  const streaks = [];
  function size() { const d = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; cv.width = W * d; cv.height = H * d; g.setTransform(d, 0, 0, d, 0, 0); }
  addEventListener("resize", size); size();
  let last = 0, off = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (document.hidden || ts - last < 33) return;                 // 約 30 fps，分頁在背景就停
    last = ts; off = (off + 0.6) % 40;
    g.clearRect(0, 0, W, H);
    // 地板網格（畫面下 40%）
    const hz = H * 0.6, vx = W / 2;
    g.lineWidth = 1;
    for (let i = -14; i <= 14; i++) {
      g.strokeStyle = `rgba(77,155,255,${0.07 - Math.abs(i) * 0.003})`;
      g.beginPath(); g.moveTo(vx, hz); g.lineTo(vx + i * W / 9, H); g.stroke();
    }
    for (let j = 0; j < 14; j++) {
      const p = ((j * 40 + off) / 560), y = hz + (H - hz) * p * p;
      g.strokeStyle = `rgba(77,155,255,${0.02 + p * 0.07})`;
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    }
    // 粒子
    for (const d of dots) {
      d.y -= d.v; if (d.y < 0) { d.y = 1; d.x = Math.random(); }
      g.fillStyle = d.gold ? "rgba(255,196,0,.55)" : "rgba(143,193,255,.45)";
      g.beginPath(); g.arc(d.x * W, d.y * H, d.r, 0, 7); g.fill();
    }
    // 流星
    if (Math.random() < 0.012) streaks.push({ x: Math.random() * W, y: Math.random() * H * 0.5, l: 0, gold: Math.random() < .3 });
    for (let i = streaks.length - 1; i >= 0; i--) {
      const s = streaks[i]; s.l += 0.04;
      if (s.l > 1) { streaks.splice(i, 1); continue; }
      const len = 160, x2 = s.x + s.l * 420, y2 = s.y + s.l * 120;
      const gr = g.createLinearGradient(x2 - len, y2 - len * .29, x2, y2);
      gr.addColorStop(0, "rgba(0,0,0,0)"); gr.addColorStop(1, s.gold ? "rgba(255,196,0,.7)" : "rgba(143,193,255,.7)");
      g.strokeStyle = gr; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(x2 - len, y2 - len * .29); g.lineTo(x2, y2); g.stroke();
    }
  }
  requestAnimationFrame(frame);

  /* ── 3. 數字一變就閃一下（權益、損益、勝率、風險…） ── */
  const watch = ["tEq", "tNet", "tWin", "tRisk", "equity", "kTrades", "kWL", "kCost"];
  addEventListener("DOMContentLoaded", () => {
    for (const id of watch) {
      const el = document.getElementById(id);
      if (!el) continue;
      let prev = el.textContent;
      new MutationObserver(() => {
        if (el.textContent === prev) return;
        prev = el.textContent;
        el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump");
      }).observe(el, { childList: true, characterData: true, subtree: true });
    }
  });
})();
