/* 東石・下拉更新（主人 115/12/12：東石出品的 App，手機版一律要有）
   EastonePTR({ el, onRefresh, skip, theme })
   el：會捲動的那一層（省略＝整頁）；onRefresh：async 重抓資料（省略＝重新整理整頁）
   skip：回傳 true 時不啟動（例如正在拖曳）；theme："black"（黑金，預設）或 "blue"（家辦藍金） */
(function () {
  window.EastonePTR = function (o) {
    o = o || {};
    if (!("ontouchstart" in window)) return;               // 只給手機／平板
    const T = o.theme === "blue"
      ? { bg: "rgba(13,27,62,.94)", line: "rgba(212,175,55,.5)", ink: "#d4af37" }
      : { bg: "rgba(23,21,18,.94)", line: "rgba(212,176,106,.45)", ink: "#d9b46c" };
    const st = document.createElement("style");
    st.textContent = `#eptr{position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 56px);z-index:9999;display:flex;align-items:center;gap:8px;padding:6px 14px;border-radius:99px;
background:${T.bg};border:1px solid ${T.line};color:${T.ink};font-size:13px;line-height:1.4;transform:translate(-50%,-90px);opacity:0;pointer-events:none;transition:transform .2s,opacity .2s}
#eptr i{width:14px;height:14px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%}
#eptr.spin i{animation:eptrSpin .7s linear infinite}@keyframes eptrSpin{to{transform:rotate(360deg)}}`;
    document.head.appendChild(st);
    const ptr = document.createElement("div"); ptr.id = "eptr"; ptr.setAttribute("aria-hidden", "true");
    ptr.innerHTML = "<i></i><span>下拉更新</span>"; document.body.appendChild(ptr);
    const lab = ptr.querySelector("span");
    const target = o.el || window, top = () => (o.el ? o.el.scrollTop : (window.scrollY || document.documentElement.scrollTop));
    let x0 = null, y0 = null, dy = 0, busy = false;
    const hide = () => { ptr.style.opacity = 0; ptr.style.transform = ""; };
    target.addEventListener("touchstart", (e) => {
      if (busy || e.touches.length !== 1 || top() > 0 || (o.skip && o.skip())) { y0 = null; return; }
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dy = 0;
    }, { passive: true });
    target.addEventListener("touchmove", (e) => {
      if (y0 == null) return;
      const dx = e.touches[0].clientX - x0; dy = e.touches[0].clientY - y0;
      if (Math.abs(dx) > Math.abs(dy) || (o.skip && o.skip()) || top() > 0) { y0 = null; hide(); return; }   // 左右滑、拖曳中就讓給原本的手勢
      if (dy <= 0) { ptr.style.opacity = 0; return; }
      const k = Math.min(dy, 120); ptr.style.opacity = Math.min(1, k / 60); ptr.style.transform = `translate(-50%, ${k * .5 - 40}px)`;
      lab.textContent = dy > 80 ? "放開更新" : "下拉更新";
    }, { passive: true });
    target.addEventListener("touchend", async () => {
      if (y0 == null) return; const go = dy > 80; y0 = null;
      if (!go) { hide(); return; }
      busy = true; ptr.classList.add("spin"); lab.textContent = "更新中…"; ptr.style.transform = "translate(-50%, 10px)";
      try { if (o.onRefresh) await o.onRefresh(); else { location.reload(); return; } } catch (e) { console.warn(e); }
      lab.textContent = "已更新"; setTimeout(() => { ptr.classList.remove("spin"); hide(); busy = false; }, 600);
    });
  };
  // <script src="/arthur/ptr.js" data-auto="blue"> → 自動啟用、放手後重新整理整頁
  const me = document.currentScript;
  if (me && me.dataset.auto) {
    const go = () => window.EastonePTR({ theme: me.dataset.auto });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
  }
})();
