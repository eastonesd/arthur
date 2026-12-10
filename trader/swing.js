/* 突破月線 v1/v2 模擬帳本（唯讀）：讀 trader_swing（電腦每晚收盤後同步）。手機與窄螢幕才顯示。 */
"use strict";
(async () => {
  const CFG = window.JARVIS_CONFIG || {};
  if (!window.supabase || !CFG.supabaseUrl || matchMedia("(min-width: 1101px)").matches) return;
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return;
  const { data, error } = await sb.from("trader_swing").select("strategy, name, day, book, events, updated_at").order("strategy");
  if (error || !data?.length) return;
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const n = (v, d = 0) => Number(v || 0).toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d });
  const roc = (iso) => iso ? `${+iso.slice(0, 4) - 1911}/${iso.slice(5, 7)}/${iso.slice(8, 10)}` : "—";
  const START = 10000;
  const $ = (id) => document.getElementById(id);
  $("swingBody").innerHTML = data.map((r) => {
    const b = r.book || {}, evs = r.events || [];
    const close = [...evs].reverse().find((e) => e.type === "close");
    const eq = close ? close.equity : b.cash, pnl = eq - START;
    const pos = Object.values(b.positions || {});
    const today = evs.filter((e) => e.day === r.day && e.type !== "close" && e.type !== "skip");
    const skips = evs.filter((e) => e.day === r.day && e.type === "skip").length;
    return `<div class="sw"><div class="sw-h"><b>${esc(r.name)}</b><span class="sub">${roc(r.day)} 收盤</span></div>
      <div class="sw-h"><span class="eq">NT$ ${n(eq)}</span><span class="${pnl >= 0 ? "up" : "down"} mono">${pnl >= 0 ? "+" : ""}${n(pnl)}（${pnl >= 0 ? "+" : ""}${n(pnl / START * 100, 2)}%）</span></div>
      <div class="sub">現金 ${n(b.cash)}・持股 ${pos.length} 檔${b.paused ? `・<span class="up">暫停新倉：${esc(b.paused)}</span>` : ""}</div>
      ${pos.length ? `<div class="pos mono">${pos.map((p) => `<span>${esc(p.code)}</span><span>${n(p.shares)} 股 @ ${n(p.entry_px, 2)}</span><span class="sub">第 ${p.days_held} 天</span>`).join("")}</div>` : ""}
      <div class="ev">${today.length ? today.slice(0, 6).map((e) => `・${esc(e.msg || e.type)}`).join("<br>") : close?.market ? `・${esc(close.market)}` : "・今天沒有買賣"}${skips ? `<br>・因年線開關略過 ${skips} 檔` : ""}</div></div>`;
  }).join("");
  const last = data.map((r) => r.updated_at).sort().pop();
  $("swingTag").textContent = last ? `同步 ${new Date(last).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}` : "—";
  $("swingBox").hidden = false;
})().catch((e) => console.warn("[swing]", e));
