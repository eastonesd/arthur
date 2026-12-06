/* 東石交易大腦 — a read-only projection of the event log (src/eastone_trader/events.py), styled as a live
 * "brain" command center. It never places orders and never holds broker credentials.
 * Data: window.EASTONE_EVENTS (live/events.js, else demo/events.js) or ?src=<events.jsonl url>;
 * research stats: window.EASTONE_LAB (lab.js, written by `python -m eastone_trader.jobs.lab_board`).
 */
"use strict";
const SCHEMA_VERSION = 1;
const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat("zh-TW");
const num = (v) => Number(v ?? 0);
const money = (v) => nf.format(Math.round(num(v)));
const signed = (v) => (num(v) > 0 ? "+" : num(v) < 0 ? "−" : "±") + nf.format(Math.abs(Math.round(num(v))));
const cls = (v) => (num(v) > 0 ? "up" : num(v) < 0 ? "down" : "");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const hms = (ts) => (ts || "").slice(11, 19);
const hm = (ts) => (ts || "").slice(11, 16);
const mins = (ts) => { const t = (ts || "").slice(11, 16).split(":"); return +t[0] * 60 + +t[1]; };
const REDUCE = matchMedia("(prefers-reduced-motion: reduce)").matches;

const KIND = { boot: "啟動", health: "健檢", mark: "權益", universe: "候選池", flag: "標記", reject: "攔下", pass: "通過",
  sized: "部位", submit: "委託", fill: "成交", exit: "出場", trade_closed: "結算", cancel: "取消", cutoff: "截止",
  halt: "停止", settlement: "日結", close: "收工" };
const RULES = { halted: "系統已停止", time_window: "超過進場時間", stale_quote: "行情延遲", daily_loss: "單日虧損上限",
  max_concurrent: "同時持倉上限", one_trade_per_symbol: "同檔一天一次", long_only: "只做多", reference_price: "沒有昨收價",
  near_limit_up: "太接近漲停", near_limit: "太接近漲停", stop_below_entry: "停損設定錯誤",
  range_vs_cost: "波動不夠付成本", size_zero: "不足一張", stale: "行情延遲" };
const GATES = ["halted", "time_window", "stale_quote", "daily_loss", "max_concurrent", "one_trade_per_symbol", "long_only",
  "near_limit_up", "stop_below_entry"];
const AGENTS = [
  { id: "scanner", name: "掃描", c: "#4d9bff" }, { id: "risk", name: "風控", c: "#ff8a3d" },
  { id: "sizer", name: "部位", c: "#8fc1ff" }, { id: "executor", name: "執行", c: "#ffc400" },
  { id: "ledger", name: "權益", c: "#ff4d6a" }, { id: "system", name: "系統", c: "#8297b0" },
  { id: "you", name: "您", c: "#2dff9a" },
];

let EVENTS = [], cursor = 0, playing = false, timer = null;
// Live paper day: the big clock is the real Taipei time; the event clock stays in the status line.
// (Quiet mornings have no new events, so an event clock would look frozen at the 08:40 start.)
const isLive = () => EVENTS[0]?.mode === "paper" && !new URLSearchParams(location.search).get("src");
function tickClock() {
  if (!isLive()) return;
  $("clock").textContent = new Date().toLocaleTimeString("zh-TW", { hour12: false, timeZone: "Asia/Taipei" });
}

/* ───────────── data ───────────── */
// A host page may supply its own feed (the phone view in A.R.T.H.U.R. reads the cloud mirror):
//   window.EASTONE_FETCH = async () => ({ events, source })  — used for the first load and every live poll.
async function loadEvents() {
  if (window.EASTONE_FETCH) { const r = await window.EASTONE_FETCH(); return { events: r.events, label: r.source }; }
  const src = new URLSearchParams(location.search).get("src");
  if (src) {
    const text = await (await fetch(src, { cache: "no-cache" })).text();
    return { events: text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)), label: src };
  }
  return { events: window.EASTONE_EVENTS || [], label: window.EASTONE_SOURCE || "live/events.js" };
}

function derive(evs) {
  const s = { last: evs[evs.length - 1], boot: null, cands: new Map(), trades: [], open: new Map(), marks: [],
    rejects: [], sized: null, lastRisk: null, settlement: null, mode: evs[0]?.mode || "demo", universe: 0 };
  for (const e of evs) {
    if (e.kind === "boot") s.boot = e;
    if (e.kind === "universe") s.universe = num(e.data?.count);
    if (e.component === "scanner" && e.kind === "flag")
      s.cands.set(e.decision_id, { sym: e.symbol, name: e.data?.name, rvol: num(e.data?.rvol), state: "flag" });
    const c = e.decision_id && s.cands.get(e.decision_id);
    if (c) {
      if (e.kind === "reject") { c.state = "reject"; c.why = e.data?.rule; }
      if (e.kind === "pass") c.state = "pass";
      if (e.kind === "sized") c.state = "sized";
      if (e.kind === "fill") c.state = "open";
      if (e.kind === "cancel") c.state = "cancel";
      if (e.kind === "trade_closed") c.state = num(e.data?.net) >= 0 ? "win" : "loss";
    }
    if (e.kind === "reject") s.rejects.push(e);
    if (e.kind === "reject" || e.kind === "pass") s.lastRisk = e;
    if (e.kind === "sized") s.sized = e;
    if (e.kind === "fill" && e.data?.side === "buy") s.open.set(e.decision_id || e.symbol, e);
    if (e.kind === "trade_closed") { s.trades.push(e); s.open.delete(e.decision_id || e.symbol); }
    if (e.kind === "mark") s.marks.push({ ts: e.ts, eq: num(e.data?.equity) });
    if (e.kind === "settlement") s.settlement = e;
  }
  const sum = (k) => s.trades.reduce((a, t) => a + num(t.data[k]), 0);
  s.start = s.marks[0]?.eq ?? num(s.boot?.data?.equity);
  s.equity = s.marks.length ? s.marks[s.marks.length - 1].eq : s.start;
  s.net = s.settlement ? num(s.settlement.data.net) : sum("net");
  s.cost = s.settlement ? num(s.settlement.data.fees) + num(s.settlement.data.tax) : sum("buy_fee") + sum("sell_fee") + sum("tax");
  s.wins = s.trades.filter((t) => num(t.data.net) > 0).length;
  s.losses = s.trades.length - s.wins;
  s.rs = s.trades.map((t) => num(t.data.r));
  s.riskUsed = s.rs.reduce((a, r) => a + Math.max(0, -r), 0);
  s.limit = num(s.boot?.data?.daily_loss_limit_r ?? 3) || 3;
  return s;
}

/* ───────────── render ───────────── */
function render() {
  const evs = EVENTS.slice(0, cursor);
  const s = derive(evs);
  const done = cursor >= EVENTS.length;
  const mode = s.mode;

  $("mode").textContent = mode === "paper" ? "模擬" : mode === "replay" ? "重播" : "示範";
  $("mode").className = "badge " + (mode === "paper" ? "" : mode);
  const lastAt = s.last ? `最後紀錄 ${hm(s.last.ts)}` : "";
  $("state").textContent = done ? (s.settlement ? `已收盤 · ${lastAt}` : mode === "paper" ? `盤中跟隨 · ${lastAt}` : "待命")
    : playing ? "播放中" : "暫停";
  $("play").textContent = playing ? "暫停" : "播放";
  if (!isLive()) $("clock").textContent = s.last ? hms(s.last.ts) : "--:--:--";   // replay/demo: the event clock

  // top stats
  $("tEq").textContent = s.equity ? money(s.equity) : "—";
  $("tNet").textContent = signed(s.net); $("tNet").className = "tv " + cls(s.net);
  $("tWin").textContent = s.trades.length ? Math.round((100 * s.wins) / s.trades.length) + "%" : "—";
  $("tRisk").textContent = `${s.riskUsed.toFixed(1)}R / ${s.limit}R`;
  $("tRisk").className = "tv " + (s.riskUsed >= s.limit ? "up" : "");

  // wallet
  $("strat").textContent = `策略 ${s.boot?.data?.strategy || "—"} · 同時最多 ${s.boot?.data?.max_concurrent ?? "—"} 檔`;
  $("equity").textContent = s.equity ? money(s.equity) : "—";
  $("equity").className = "hero mono " + cls(s.equity - s.start);
  $("eqDelta").innerHTML = `今日 <span class="${cls(s.net)}">${signed(s.net)}</span>　起始 ${money(s.start)}`;
  $("kTrades").textContent = s.trades.length;
  $("kWL").innerHTML = `<span class="up">${s.wins}</span> / <span class="down">${s.losses}</span>`;
  $("kCost").textContent = money(s.cost);
  $("kRiskPer").textContent = s.boot?.data?.risk_per_trade || "—";
  $("walletState").textContent = s.settlement ? "已日結" : s.open.size ? `持倉 ${s.open.size} 檔` : "空手";
  $("walletState").className = s.open.size ? "hot" : "ok";

  renderFlow(evs); renderTape(evs); renderEquity(s); renderSwarm(s); renderGauge(s); renderLadder(s);
  renderFormulas(s); renderTrades(s); renderRejects(s); renderLog(evs);
  $("coreTag").textContent = s.last ? `${KIND[s.last.kind] || s.last.kind} · ${hm(s.last.ts)}` : "—";
  $("coreMsg").textContent = s.last ? `› ${s.last.msg}` : "—";
}

function renderFlow(evs) {
  const n = 24, el = $("flow");
  if (!evs.length) { el.innerHTML = ""; return; }
  const t0 = mins(evs[0].ts), t1 = Math.max(t0 + 1, mins(evs[evs.length - 1].ts));
  const b = new Array(n).fill(0);
  for (const e of evs) b[Math.min(n - 1, Math.floor(((mins(e.ts) - t0) / (t1 - t0 + 1)) * n))]++;
  const mx = Math.max(...b, 1);
  el.innerHTML = b.map((v) => `<i style="height:${Math.max(6, (100 * v) / mx)}%"></i>`).join("");
}

function renderTape(evs) {
  const items = evs.slice(-14).reverse().map((e) => `<span><b>${esc(KIND[e.kind] || e.kind)}${e.symbol ? " " + esc(e.symbol) : ""}</b>${esc(e.msg)}</span>`);
  const html = items.join("") || "<span>等待第一筆紀錄…</span>";
  const tr = $("tape");
  if (tr.dataset.h !== html) { tr.dataset.h = html; tr.innerHTML = html + html; }
}

function renderEquity(s) {
  const svg = $("eqChart"), W = Math.max(200, Math.round(svg.clientWidth)), H = Math.max(90, Math.round(svg.clientHeight)), P = 18;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const pts = s.marks.length ? s.marks : s.start ? [{ ts: s.last?.ts, eq: s.start }] : [];
  if (!pts.length) { svg.innerHTML = ""; return; }
  const x0 = 9 * 60, x1 = 13 * 60 + 35;
  const eqs = pts.map((p) => p.eq).concat([s.start]);
  let lo = Math.min(...eqs), hi = Math.max(...eqs);
  const pad = Math.max((hi - lo) * 0.25, s.start * 0.0015); lo -= pad; hi += pad;
  const X = (ts) => P + ((Math.min(Math.max(mins(ts), x0), x1) - x0) / (x1 - x0)) * (W - 2 * P);
  const Y = (v) => H - P - ((v - lo) / (hi - lo)) * (H - 2 * P);
  const up = s.equity >= s.start, col = up ? "#ff4d6a" : "#2dff9a";
  let d = `M ${X(pts[0].ts)} ${Y(pts[0].eq)}`;
  for (let i = 1; i < pts.length; i++) d += ` H ${X(pts[i].ts)} V ${Y(pts[i].eq)}`;
  const lastX = X(pts[pts.length - 1].ts);
  const grid = [0, .25, .5, .75, 1].map((k) => `<line x1="${P}" x2="${W - P}" y1="${P + k * (H - 2 * P)}" y2="${P + k * (H - 2 * P)}" stroke="rgba(61,139,255,.16)" stroke-dasharray="2 4"/>`).join("");
  const hours = [9, 10, 11, 12, 13].map((h) => { const x = P + ((h * 60 - x0) / (x1 - x0)) * (W - 2 * P);
    return `<text x="${x}" y="${H - 3}" fill="#4f6480" font-size="10" font-family="Chakra Petch" text-anchor="middle">${h}:00</text>`; }).join("");
  const dots = s.trades.map((t) => { const r = num(t.data.r), c = r >= 0 ? "#ff4d6a" : "#2dff9a";
    const m = s.marks.filter((p) => p.ts <= t.ts).pop();
    return `<circle cx="${X(t.data.exit_ts || t.ts)}" cy="${Y(m ? m.eq : s.equity)}" r="5" fill="${c}" stroke="#02030a" stroke-width="2"><title>${esc(t.data.name || t.symbol)} ${r.toFixed(2)}R</title></circle>`; }).join("");
  svg.innerHTML = `<defs><linearGradient id="eqg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".45"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient>
    <filter id="glow"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
    ${grid}${hours}
    <line x1="${P}" x2="${W - P}" y1="${Y(s.start)}" y2="${Y(s.start)}" stroke="#ffc400" stroke-opacity=".5" stroke-dasharray="6 5"/>
    <path d="${d} H ${lastX} V ${H - P} H ${X(pts[0].ts)} Z" fill="url(#eqg)"/>
    <path d="${d}" fill="none" stroke="${col}" stroke-width="2.4" filter="url(#glow)" vector-effect="non-scaling-stroke"/>
    ${dots}<circle cx="${lastX}" cy="${Y(s.equity)}" r="4" fill="#fff"/>`;
  const mx = Math.max(...pts.map((p) => p.eq)), mn = Math.min(...pts.map((p) => p.eq));
  $("legend").innerHTML = [["現在", s.equity, col], ["最高", mx, "#ff4d6a"], ["最低", mn, "#2dff9a"], ["起始", s.start, "#ffc400"]]
    .map(([k, v, c]) => `<div style="border-color:${c}">${k}<b>${money(v)}</b></div>`).join("");
  $("streamTag").textContent = `${signed(s.equity - s.start)}（${s.start ? (((s.equity - s.start) / s.start) * 100).toFixed(2) : "0.00"}%）`;
  $("streamTag").className = num(s.equity - s.start) >= 0 ? "hot" : "ok";
}

function renderSwarm(s) {
  const rs = s.rs, avg = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0;
  const held = s.trades.map((t) => (t.data.entry_ts && t.data.exit_ts ? mins(t.data.exit_ts) - mins(t.data.entry_ts) : null)).filter((v) => v !== null);
  $("swarmStats").innerHTML = [
    ["平均每筆", rs.length ? `${avg >= 0 ? "+" : ""}${avg.toFixed(2)}R` : "—", cls(avg)],
    ["最大獲利", rs.length ? `+${Math.max(...rs, 0).toFixed(2)}R` : "—", "up"],
    ["最大虧損", rs.length ? `${Math.min(...rs, 0).toFixed(2)}R` : "—", "down"],
    ["平均持有", held.length ? `${Math.round(held.reduce((a, b) => a + b, 0) / held.length)} 分鐘` : "—", ""],
    ["持倉中", `${s.open.size} 檔`, s.open.size ? "up" : ""],
  ].map(([k, v, c]) => `<div>${k}<b class="${c}">${v}</b></div>`).join("");
  const svg = $("swarm"), W = Math.max(200, Math.round(svg.clientWidth)), H = Math.max(80, Math.round(svg.clientHeight)), lo = -2, hi = 3;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const yW = H * .28, yL = H * .67, base = H - 16;
  const X = (r) => 14 + ((Math.min(Math.max(r, lo), hi) - lo) / (hi - lo)) * (W - 28);
  const ticks = [-2, -1, 0, 1, 2, 3].map((v) => `<line x1="${X(v)}" x2="${X(v)}" y1="14" y2="${base - 6}" stroke="${v === 0 ? "rgba(61,139,255,.55)" : "rgba(61,139,255,.14)"}"/><text x="${X(v)}" y="${base + 10}" fill="#4f6480" font-size="9" font-family="Chakra Petch" text-anchor="middle">${v > 0 ? "+" : ""}${v}R</text>`).join("");
  const dots = s.trades.map((t, i) => { const r = num(t.data.r), win = r >= 0;
    const y = (win ? yW : yL) + ((i * 37) % 17) - 8;
    return `<circle cx="${X(r)}" cy="${y}" r="${4 + Math.min(4, Math.abs(r) * 1.5)}" fill="${win ? "#ff4d6a" : "#2dff9a"}" opacity=".9"><title>${esc(t.data.name || t.symbol)} ${r.toFixed(2)}R</title></circle>`; }).join("");
  const opens = [...s.open.values()].map((e, i) => `<circle cx="${X(0)}" cy="${(yW + yL) / 2 + i * 6}" r="5" fill="#ff8a3d"><animate attributeName="opacity" values="1;.3;1" dur="1.4s" repeatCount="indefinite"/></circle>`).join("");
  svg.innerHTML = `${ticks}<text x="14" y="12" fill="#ff4d6a" font-size="10" font-family="Chakra Petch">獲利</text><text x="14" y="${base - 8}" fill="#2dff9a" font-size="10" font-family="Chakra Petch">虧損</text>${dots}${opens}`;
}

function renderGauge(s) {
  const svg = $("gauge"), cx = 150, cy = 128, R = 108;
  const used = Math.min(s.riskUsed, s.limit), frac = used / s.limit;
  const P = (f, r = R) => [cx - r * Math.cos(Math.PI * f), cy - r * Math.sin(Math.PI * f)];
  const seg = [];
  for (let i = 0; i < 30; i++) {
    const f0 = i / 30 + 0.004, f1 = (i + 1) / 30 - 0.004;
    const [a, b] = P(f0), [c, d] = P(f1), [e, f] = P(f1, R - 14), [g, h] = P(f0, R - 14);
    const t = i / 29, col = t < .5 ? "#2dff9a" : t < .8 ? "#ffc400" : "#ff4d6a";
    seg.push(`<path d="M${a} ${b} A${R} ${R} 0 0 1 ${c} ${d} L${e} ${f} A${R - 14} ${R - 14} 0 0 0 ${g} ${h} Z" fill="${col}" opacity="${i / 30 < frac ? 1 : .18}"/>`);
  }
  for (let i = 0; i <= 60; i++) { const [a, b] = P(i / 60, R + 4), [c, d] = P(i / 60, R + (i % 10 ? 8 : 13));
    seg.push(`<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" stroke="${i % 10 ? "rgba(61,139,255,.5)" : "#ffc400"}" stroke-width="${i % 10 ? .7 : 1.4}"/>`); }
  const [nx, ny] = P(frac, R - 22);
  svg.innerHTML = `${seg.join("")}
    <line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="#ffc400" stroke-width="2.5"/><rect x="${cx - 6}" y="${cy - 6}" width="12" height="12" fill="#02030a" stroke="#ffc400" stroke-width="2" transform="rotate(45 ${cx} ${cy})"/>
    <text x="${P(0)[0] + 7}" y="${cy + 16}" fill="#4f6480" font-size="11" font-family="Chakra Petch" text-anchor="middle">0R</text>
    <text x="${P(1)[0] - 7}" y="${cy + 16}" fill="#4f6480" font-size="11" font-family="Chakra Petch" text-anchor="middle">${s.limit}R</text>
    <text x="${cx}" y="${cy + 44}" fill="${frac >= 1 ? "#ff4d6a" : "#2dff9a"}" font-size="30" font-weight="600" font-family="Chakra Petch" text-anchor="middle">${s.riskUsed.toFixed(1)}R</text>
    <text x="${cx}" y="${cy + 64}" fill="#8297b0" font-size="12" font-family="Iansui" text-anchor="middle">今日已用風險 · 到 ${s.limit}R 就停止開新倉</text>`;
  const r = s.lastRisk, bad = r?.kind === "reject" ? r.data?.rule : null;
  const badIx = bad ? Math.max(0, GATES.indexOf(bad === "near_limit" || bad === "reference_price" ? "near_limit_up" : bad)) : -1;
  $("gates").innerHTML = GATES.map((g, i) => `<i class="${!r ? "" : bad ? (i < badIx ? "pass" : i === badIx ? "fail" : "") : "pass"}" title="${RULES[g]}"></i>`).join("");
}

function renderLadder(s) {
  const c = [...s.cands.values()].sort((a, b) => b.rvol - a.rvol);
  const mx = Math.max(...c.map((x) => x.rvol), 1);
  const lab = { flag: "已標記", pass: "風控過", sized: "算張數", open: "持倉中", win: "獲利", loss: "虧損", reject: "攔下", cancel: "未成交" };
  const col = { flag: "#4d9bff", pass: "#ffc400", sized: "#8fc1ff", open: "#ff8a3d", win: "#ff4d6a", loss: "#2dff9a", reject: "#2a3a55", cancel: "#2a3a55" };
  $("ladder").innerHTML = c.length ? c.map((x) => `<div class="lrow"><div class="nm"><b>${esc(x.sym)}</b>${esc(x.name || "")}</div>
    <div class="lbar"><i style="width:${(100 * x.rvol) / mx}%;background:linear-gradient(90deg,${col[x.state]}55,${col[x.state]});box-shadow:0 0 10px ${col[x.state]}88"></i></div>
    <div class="st ${x.state}">${x.rvol.toFixed(1)}× ${lab[x.state]}</div></div>`).join("")
    : `<div class="empty">還沒有股票被標記（量能暴增＋跳空才會出現）</div>`;
  $("radarTag").textContent = `候選池 ${s.universe || "—"} 檔 · 標記 ${c.length}`;
}

function renderFormulas(s) {
  const z = s.sized?.data;
  $("fxSize").textContent = z ? `${s.sized.symbol}｜${money(z.risk_budget)} ÷ ${z.risk_per_share} → ${num(z.qty) / 1000} 張　停損 ${z.stop}　目標 ${z.target}` : "等待第一筆部位計算";
  const t = s.trades[s.trades.length - 1]?.data;
  $("fxExit").textContent = t ? `${t.name || ""}｜${t.entry} → ${t.exit}｜${t.exit_reason}｜${num(t.r) >= 0 ? "+" : ""}${num(t.r).toFixed(2)}R` : "等待第一筆出場";
}

function renderTrades(s) {
  const open = [...s.open.values()].map((e) => `<div class="tc open"><span class="tag">持倉</span>
    <div class="what">${esc(e.symbol)} <small>${num(e.data.qty) / 1000} 張 @ ${esc(e.data.price)}</small></div><div class="amt">—</div>
    <div class="why"><span>${esc(e.msg)}</span><span>${hm(e.ts)}</span></div></div>`);
  const closed = s.trades.slice().reverse().map((t) => { const d = t.data, w = num(d.net) > 0;
    return `<div class="tc ${w ? "win" : "loss"}"><span class="tag">${w ? "獲利" : "虧損"}</span>
    <div class="what">${esc(t.symbol)} ${esc(d.name || "")} <small>${num(d.qty) / 1000} 張 · ${esc(d.entry)} → ${esc(d.exit)}</small></div>
    <div class="amt ${w ? "up" : "down"}">${signed(d.net)}</div>
    <div class="why"><span>${esc(d.exit_reason)} · ${num(d.r) >= 0 ? "+" : ""}${num(d.r).toFixed(2)}R · 費稅 ${money(num(d.buy_fee) + num(d.sell_fee) + num(d.tax))}</span><span>${hm(d.entry_ts)}→${hm(d.exit_ts)}</span></div></div>`; });
  $("tradeList").innerHTML = open.concat(closed).join("") || `<div class="empty">今天還沒有交易</div>`;
}

function renderRejects(s) {
  const cnt = {};
  for (const r of s.rejects) { const k = RULES[r.data?.rule] || r.data?.rule || "其他"; cnt[k] = (cnt[k] || 0) + 1; }
  const rows = Object.entries(cnt).sort((a, b) => b[1] - a[1]);
  const mx = Math.max(1, ...rows.map((r) => r[1]));
  $("rejectBars").innerHTML = rows.length ? rows.map(([k, v]) => `<div class="bar"><div><span>${esc(k)}</span><b class="mono">${v}</b></div><i style="width:${(100 * v) / mx}%"></i></div>`).join("")
    : `<div class="empty">今天沒有被攔下的訊號</div>`;
}

function renderLog(evs) {
  const bad = ["reject", "cancel", "halt"], good = ["fill", "exit", "trade_closed", "settlement"];
  $("log").innerHTML = evs.slice(-120).reverse().map((e) => `<div><span class="t">${hms(e.ts)}</span><span class="k ${bad.includes(e.kind) ? "bad" : good.includes(e.kind) ? "good" : ""}">${esc(KIND[e.kind] || e.kind)}</span><span>${e.symbol ? `<b>${esc(e.symbol)}</b> ` : ""}${esc(e.msg)}</span></div>`).join("");
  $("logCount").textContent = `${evs.length} 筆`;
}

/* ───────────── 策略工廠 ───────────── */
function renderLab() {
  const L = window.EASTONE_LAB;
  if (!L) { $("labNote").textContent = "尚未產生研究摘要（lab.js）。"; $("labTag").textContent = "—"; return; }
  $("labTag").textContent = L.updated_roc;            // 「更新」兩字拿掉，100% 縮放下才放得下完整時間
  $("labTag").title = `研究摘要更新時間 ${L.updated_roc}`;
  $("labKpi").innerHTML = [["已測試", L.units], ["統計顯著", L.significant ?? 0], ["全部通過", L.passed.length], ["策略種類", L.strategies]]
    .map(([k, v]) => `<div><span>${k}</span><b class="mono ${k === "全部通過" ? (v ? "up" : "") : ""}">${v}</b></div>`).join("");
  $("labNote").textContent = L.passed.length ? `通過全部考試：${L.passed.join("、")}` : "目前沒有策略通過全部考試 → 不上 FTMO 戰場。「統計顯著」只是第一關，樣本數、成本壓力、隔夜利息都要再過。";
  const svg = $("labHist"), W = Math.max(200, Math.round(svg.clientWidth)), H = Math.max(70, Math.round(svg.clientHeight)), bins = L.hist, n = bins.length, mx = Math.max(1, ...bins);
  const bw = (W - 20) / n, X = (t) => 10 + ((t - L.hist_lo) / (L.hist_hi - L.hist_lo)) * (W - 20);
  svg.innerHTML = bins.map((v, i) => { const t = L.hist_lo + (i + .5) * L.hist_step, h = (v / mx) * (H - 36);
    return `<rect x="${10 + i * bw + 1}" y="${H - 22 - h}" width="${bw - 3}" height="${h}" fill="${t >= 0 ? "#ff4d6a" : "#2dff9a"}" opacity="${t >= 0 ? .85 : .55}"><title>t ${(t - L.hist_step / 2).toFixed(1)}～${(t + L.hist_step / 2).toFixed(1)}：${v} 個</title></rect>`; }).join("")
    ; svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML += `<line x1="${X(L.bar_t)}" x2="${X(L.bar_t)}" y1="4" y2="${H - 20}" stroke="#ffc400" stroke-dasharray="3 3"/><text x="${X(L.bar_t) - 5}" y="14" fill="#ffc400" font-size="12" font-family="Iansui" text-anchor="end">及格線 t≈${L.bar_t.toFixed(1)}</text>`
    + `<text x="10" y="${H - 6}" fill="#4f6480" font-size="11" font-family="Chakra Petch">t ${L.hist_lo}</text><text x="${W - 10}" y="${H - 6}" fill="#4f6480" font-size="11" font-family="Chakra Petch" text-anchor="end">t +${L.hist_hi}</text>`;
  $("labTop").innerHTML = L.top.map((r) => `<div><span>${esc(r.label)}</span><b>${r.n} 筆</b><b class="${cls(r.mean)}">t ${r.t.toFixed(2)}</b></div>`).join("");
}

/* ───────────── 神經核心動畫 ───────────── */
const brain = { pts: [], strands: [], pulses: [], rot: 0, flash: {}, lastSeen: 0 };
function initBrain() {
  const N = 650, ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2, r = Math.sqrt(1 - y * y), th = ga * i;
    brain.pts.push([Math.cos(th) * r, y, Math.sin(th) * r]);
  }
  for (let i = 0; i < 170; i++) {
    const p = brain.pts[(i * 97) % N];
    brain.strands.push({ p, len: 1.25 + ((i * 53) % 70) / 100, c: i % 9 === 0 ? "255,138,61" : i % 4 === 0 ? "255,196,0" : "77,155,255" });
  }
}
function agentPos(i, w, h, cx, cy, R) {
  const a = -Math.PI / 2 + (i / AGENTS.length) * Math.PI * 2 + brain.rot * 0.15;
  return [cx + Math.cos(a) * R * 1.75, cy + Math.sin(a) * R * 1.15];
}
function pulseFor(e) {
  const ix = Math.max(0, AGENTS.findIndex((a) => a.id === (["settlement", "close"].includes(e.kind) ? "you" : e.component)));
  const col = e.kind === "reject" || e.kind === "cancel" ? "255,138,61" : e.kind === "trade_closed" ? (num(e.data?.net) >= 0 ? "255,77,106" : "45,255,154")
    : e.kind === "fill" || e.kind === "exit" ? "255,196,0" : "77,155,255";
  brain.pulses.push({ ix, t: 0, col, out: e.kind === "settlement" || e.kind === "close" });
  brain.flash[ix] = 1;
}
function drawBrain() {
  const cv = $("brain"), dpr = Math.min(devicePixelRatio || 1, 2);
  const w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const cx = w / 2, cy = h * 0.54, R = Math.min(w / 3.9, h / 3.1);
  const cr = Math.cos(brain.rot), sr = Math.sin(brain.rot), tilt = 0.35, ct = Math.cos(tilt), st = Math.sin(tilt);
  const proj = ([x, y, z], k = 1) => { const X = x * cr + z * sr, Z = -x * sr + z * cr, Y = y * ct - Z * st, Z2 = y * st + Z * ct;
    return [cx + X * R * k, cy + Y * R * k, Z2]; };

  // core glow
  const gr = g.createRadialGradient(cx, cy, 0, cx, cy, R * 1.1);
  gr.addColorStop(0, "rgba(140,195,255,.55)"); gr.addColorStop(.25, "rgba(77,155,255,.18)"); gr.addColorStop(1, "rgba(77,155,255,0)");
  g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, R * 1.1, 0, 7); g.fill();

  // strands
  for (const s of brain.strands) {
    const [x1, y1, z] = proj(s.p, 1), [x2, y2] = proj(s.p, s.len);
    g.strokeStyle = `rgba(${s.c},${z > 0 ? .5 : .14})`; g.lineWidth = .8;
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    if (z > 0.3) { g.fillStyle = `rgba(${s.c},.9)`; g.beginPath(); g.arc(x2, y2, 1.6, 0, 7); g.fill(); }
  }
  // sphere points
  for (const p of brain.pts) {
    const [x, y, z] = proj(p); const a = 0.15 + 0.6 * ((z + 1) / 2);
    g.fillStyle = `rgba(120,180,255,${a})`; g.fillRect(x, y, 1.6, 1.6);
  }
  // tick ring
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2 + brain.rot * 0.2, r1 = R * 1.42, r2 = r1 + (i % 10 ? 5 : 11);
    g.strokeStyle = i % 10 ? "rgba(77,155,255,.45)" : "rgba(255,196,0,.9)"; g.lineWidth = i % 10 ? .7 : 1.4;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); g.stroke();
  }
  // orbit ring + day progress arc (09:00→13:30)
  g.strokeStyle = "rgba(77,155,255,.18)"; g.lineWidth = 1;
  g.beginPath(); g.ellipse(cx, cy, R * 1.75, R * 1.15, 0, 0, 7); g.stroke();
  const last = EVENTS[cursor - 1], prog = last ? Math.min(1, Math.max(0, (mins(last.ts) - 540) / 270)) : 0;
  g.strokeStyle = "rgba(255,196,0,.95)"; g.lineWidth = 2.4; g.shadowColor = "#ffc400"; g.shadowBlur = 12;
  g.beginPath(); g.ellipse(cx, cy, R * 1.28, R * 1.28, 0, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2); g.stroke(); g.shadowBlur = 0;
  g.fillStyle = "rgba(255,196,0,.95)"; g.font = "500 11px Chakra Petch"; g.textAlign = "center";
  g.fillText(`盤中進度 ${Math.round(prog * 100)}%`, cx, cy - R * 1.28 - 6);

  // radar sweep: a rotating wedge of light around the core
  const sw = (brain.rot * 3) % (Math.PI * 2);
  const wedge = g.createConicGradient ? g.createConicGradient(sw, cx, cy) : null;
  if (wedge) {
    wedge.addColorStop(0, "rgba(255,196,0,.20)"); wedge.addColorStop(0.07, "rgba(255,196,0,0)"); wedge.addColorStop(1, "rgba(255,196,0,0)");
    g.fillStyle = wedge; g.beginPath(); g.arc(cx, cy, R * 1.42, 0, 7); g.fill();
  }
  // outer data ring: slow counter-rotating hex labels
  g.font = "500 9px Chakra Petch"; g.textAlign = "center"; g.textBaseline = "middle";
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 - brain.rot * 0.35, rr = R * 1.62;
    g.fillStyle = i % 6 ? "rgba(77,155,255,.35)" : "rgba(255,196,0,.7)";
    g.fillText(((i * 2654435761) >>> 0).toString(16).slice(0, 4).toUpperCase(), cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.92);
  }
  // agents
  AGENTS.forEach((a, i) => {
    const [x, y] = agentPos(i, w, h, cx, cy, R), f = brain.flash[i] || 0;
    g.strokeStyle = `rgba(77,155,255,${0.08 + f * .4})`; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(cx, cy); g.stroke();
    if (f > 0.35) {                                       // lightning arc while an agent is firing
      g.strokeStyle = `rgba(${f > .7 ? "255,196,0" : "143,193,255"},${f})`; g.lineWidth = 1.4; g.shadowColor = a.c; g.shadowBlur = 12;
      g.beginPath(); g.moveTo(x, y);
      for (let s = 1; s < 7; s++) { const k = s / 7, j = (Math.random() - .5) * 18 * (1 - k); g.lineTo(x + (cx - x) * k + j, y + (cy - y) * k - j); }
      g.lineTo(cx, cy); g.stroke(); g.shadowBlur = 0;
    }
    g.shadowColor = a.c; g.shadowBlur = 8 + f * 22; g.fillStyle = "#050b18"; g.strokeStyle = a.c; g.lineWidth = 1.6 + f * 2;
    const q = 17 + f * 4; g.beginPath(); g.rect(x - q, y - q * .72, q * 2, q * 1.44); g.fill(); g.stroke(); g.shadowBlur = 0;
    g.fillStyle = a.c; g.font = "13px Iansui"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(a.name, x, y + 1);
    brain.flash[i] = Math.max(0, f - 0.02);
  });
  // pulses
  brain.pulses = brain.pulses.filter((p) => p.t <= 1);
  for (const p of brain.pulses) {
    const [ax, ay] = agentPos(p.ix, w, h, cx, cy, R), k = p.out ? p.t : 1 - p.t;
    const x = cx + (ax - cx) * k, y = cy + (ay - cy) * k;
    g.shadowColor = `rgb(${p.col})`; g.shadowBlur = 16; g.fillStyle = `rgba(${p.col},1)`;
    g.beginPath(); g.arc(x, y, 4.5, 0, 7); g.fill(); g.shadowBlur = 0;
    p.t += 0.022;
  }
  g.textBaseline = "alphabetic";
}
function loop() {
  if (!REDUCE) brain.rot += 0.0035;
  while (brain.lastSeen < cursor) { const e = EVENTS[brain.lastSeen++]; if (e && cursor - brain.lastSeen < 6) pulseFor(e); }
  if (brain.lastSeen > cursor) brain.lastSeen = cursor;
  drawBrain();
  if (!REDUCE) requestAnimationFrame(loop);
}

/* ───────────── playback / live follow ───────────── */
function step() { if (cursor >= EVENTS.length) { pause(); return; } cursor++; render(); }
function play() { if (cursor >= EVENTS.length) { cursor = 0; brain.lastSeen = 0; } playing = true; clearInterval(timer); timer = setInterval(step, 900); render(); }
function pause() { playing = false; clearInterval(timer); render(); }

let liveSource = null;
function applyFresh(fresh, src) {
  const newDay = liveSource !== null && src !== liveSource;
  liveSource = src;
  if (newDay || fresh.length !== EVENTS.length) {
    const atEnd = newDay || cursor >= EVENTS.length;
    EVENTS = fresh;
    if (newDay) brain.lastSeen = 0;
    if (atEnd) cursor = EVENTS.length;
    $("src").textContent = `資料來源：${src} · ${EVENTS.length} 筆事件 · 每 10 秒更新`;
    render();
  }
}
function followLive() {
  if (EVENTS[0]?.mode !== "paper" || new URLSearchParams(location.search).get("src")) return;
  if (window.EASTONE_FETCH) { window.EASTONE_FETCH().then((r) => applyFresh(r.events, r.source)).catch(() => {}); return; }
  const sc = document.createElement("script");
  sc.src = "live/events.js?t=" + Date.now();
  sc.onload = () => {
    sc.remove();
    const fresh = window.EASTONE_EVENTS || [], src = window.EASTONE_SOURCE || "live";
    const newDay = liveSource !== null && src !== liveSource;
    liveSource = src;
    if (newDay || fresh.length !== EVENTS.length) {
      const atEnd = newDay || cursor >= EVENTS.length;
      EVENTS = fresh;
      if (newDay) brain.lastSeen = 0;
      if (atEnd) cursor = EVENTS.length;
      $("src").textContent = `資料來源：${src} · ${EVENTS.length} 筆事件 · 每 10 秒更新`;
      render();
    }
  };
  sc.onerror = () => sc.remove();
  document.body.appendChild(sc);
}

async function main() {
  const { events, label } = await loadEvents();
  if (events.find((e) => e.v !== SCHEMA_VERSION)) console.warn("schema version mismatch");
  EVENTS = events;
  $("src").textContent = `資料來源：${label} · ${events.length} 筆事件 · 唯讀`;
  initBrain(); renderLab();
  if (REDUCE || !["demo", "replay"].includes(events[0]?.mode) || new URLSearchParams(location.search).has("end")) {
    cursor = events.length; brain.lastSeen = Math.max(0, cursor - 4); render();
  } else { cursor = 3; play(); }
  $("play").onclick = () => (playing ? pause() : play());
  addEventListener("keydown", (e) => {
    if (e.code === "Space") { e.preventDefault(); playing ? pause() : play(); }
    if (e.key === "ArrowRight") { pause(); cursor = Math.min(EVENTS.length, cursor + 1); render(); }
    if (e.key === "ArrowLeft") { pause(); cursor = Math.max(0, cursor - 1); render(); }
  });
  liveSource = window.EASTONE_SOURCE || "live";
  setInterval(followLive, 10000);
  setInterval(tickClock, 1000); tickClock();
  if (REDUCE) addEventListener("resize", drawBrain);
  loop();
}
addEventListener("resize", () => { clearTimeout(window.__rz); window.__rz = setTimeout(() => { render(); renderLab(); }, 120); });
main();
