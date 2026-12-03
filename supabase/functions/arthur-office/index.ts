// ============================================================
// A.R.T.H.U.R. 家辦例行提醒（arthur-office）：個資同意書、繳稅
// 讀東石家族辦公室的 clients、client_consents，私訊主人（私訊不通才送 A.R.T.H.U.R. 頻道 arthur_discord.channels.arthur）
// 範圍：主人是團隊主管（team_members.role = manager）時，涵蓋整個團隊成員的客戶，並標示是誰的客戶
//   1. 未成年客戶滿 18 歲前 30 天：提醒請本人重簽（成年前由法定代理人簽的不算）；每位客戶只通知一次
//   2. 每月 1 日：彙整還沒上傳同意書的客戶名單
//   3. 繳稅提醒（依資產負債 fin_assets）：開徵首日、截止前 7 天各通知一次，列出要繳的客戶
//      牌照稅 4 月（車輛）、房屋稅 5 月（房屋）、綜所稅 5 月（全部客戶，只發一則總提醒）、燃料費 7 月（車輛）、地價稅 11 月（房屋、土地）
//   4. 家辦追蹤（fo_tasks、fo_notes）：逾期與 3 天內到期的待辦；年度檢視滿一年前 30 天、當天、逾期每週一；每天最多一則
//   5. 質押維持率（fin_liabilities 基金／股票質借＋fin_collateral_links）：每天用東石診股最新基金淨值、最新匯率估算，
//      寫回 est_ratio／est_at／est_detail；低於追繳線或距追繳線 5 個百分點內，每天合併成一則通知（同一客戶同一銀行合併計算）
// 排程：每天 09:05（台北）帶 x-cron-token 呼叫；body {force:true} 立即送同意書月彙整、{tax_test:"house"} 立即送某一項繳稅提醒、{dry_run:true} 只回報
// Secrets：DISCORD_BOT_TOKEN（與 arthur-discord 共用）
// ============================================================
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.117.3";

const BOT = () => Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
const json = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
async function getLink(db: SupabaseClient) {
  const { data: hub } = await db.from("arthur_hub").select("owner").limit(1).maybeSingle();
  if (!hub) return null;
  const { data } = await db.from("arthur_discord").select("owner, channels, discord_user_id").eq("owner", hub.owner).maybeSingle();
  return data ?? { owner: hub.owner, channels: {} };
}
// 這裡的通知都含客戶資料：私訊主人本人，私訊不通才退回 A.R.T.H.U.R. 頻道（主人 115/12/03）
// deno-lint-ignore no-explicit-any
async function privateTargets(link: any): Promise<string[]> {
  const out: string[] = [];
  if (link?.discord_user_id) {
    const r = await fetch("https://discord.com/api/v10/users/@me/channels", {
      method: "POST", headers: { Authorization: `Bot ${BOT()}`, "Content-Type": "application/json" }, body: JSON.stringify({ recipient_id: link.discord_user_id }) });
    if (r.ok) out.push((await r.json()).id);
  }
  if (link?.channels?.arthur) out.push(link.channels.arthur);
  return out;
}
async function send(targets: string[], _kind: string, e: { title: string; text?: string; color?: number }) {
  let last = { ok: false, status: 0 };
  for (const channelId of targets) {
    const r = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
      method: "POST", headers: { Authorization: `Bot ${BOT()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ embeds: [{ title: e.title.slice(0, 256), description: e.text?.slice(0, 4000), color: e.color ?? 0x4d9bff,
        author: { name: "A.R.T.H.U.R.", icon_url: "https://eastonesd.github.io/arthur/assets/projects/arthur.png" },
        footer: { text: "A.R.T.H.U.R." }, timestamp: new Date().toISOString() }] }),
    });
    last = { ok: r.ok, status: r.status };
    if (r.ok) break;
  }
  return last;
}

const tpeToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const addYearsIso = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y + n, m - 1, d));
  if (t.getUTCMonth() !== m - 1) t.setUTCDate(0);          // 2/29 → 2/28
  return t.toISOString().slice(0, 10);
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const roc = (iso: string) => `${Number(iso.slice(0, 4)) - 1911}/${iso.slice(5, 7)}/${iso.slice(8, 10)}`;

async function once(db: SupabaseClient, owner: string, kind: string, ref: string, day: string) {
  const { data } = await db.from("jarvis_push_log").select("ref").eq("owner", owner).eq("kind", kind).eq("ref", ref).limit(1);
  if (data?.length) return false;
  const { error } = await db.from("jarvis_push_log").insert({ owner, kind, ref, sent_on: day });
  return !error;
}

async function consentReminders(db: SupabaseClient, opt: { force?: boolean; dryRun?: boolean; taxTest?: string } = {}) {
  const link = await getLink(db);
  if (!link) return { error: "no owner" };
  const owner = link.owner;
  const targets = await privateTargets(link);
  const ch = targets.length ? targets : undefined;
  const today = tpeToday();
  const { data: team } = await db.from("team_members").select("user_id, name, role");
  const me = (team ?? []).find((t) => t.user_id === owner);
  const agents: { user_id: string; name: string }[] = me?.role === "manager" ? (team ?? []) : [{ user_id: owner, name: me?.name ?? "" }];
  const agentName = new Map(agents.map((a) => [a.user_id, a.name]));
  const ids = agents.map((a) => a.user_id);
  const [cRes, kRes] = await Promise.all([
    db.from("clients").select("owner, id, name:data->>name, birthday:data->>birthday").in("owner", ids),
    db.from("client_consents").select("owner, client_id, created_at").in("owner", ids),
  ]);
  if (cRes.error || kRes.error) return { error: (cRes.error || kRes.error)!.message };
  // 同一個身分證可能在兩位業務員名下各有一筆：以「業務員｜客戶ID」為準
  const key = (o: string, id: string) => `${o}|${id}`;
  const signed = new Map<string, string[]>();
  for (const k of kRes.data ?? []) {
    const day = new Date(Date.parse(k.created_at) + 8 * 3600_000).toISOString().slice(0, 10);
    signed.set(key(k.owner, k.client_id), [...(signed.get(key(k.owner, k.client_id)) ?? []), day]);
  }
  const whose = (o: string) => (o !== owner && agentName.get(o) ? `（${agentName.get(o)}的客戶）` : "");
  const out: Record<string, unknown> = { today, channel: !!ch };

  // 1. 滿 18 歲前 30 天（含已滿 18 歲但還沒重簽的，最多追 60 天）
  const adults: { id: string; k: string; name: string; d18: string; n: number }[] = [];
  for (const c of cRes.data ?? []) {
    const b = String(c.birthday ?? "");
    if (!/^\d{4}-\d{2}-\d{2}/.test(b)) continue;
    const d18 = addYearsIso(b.slice(0, 10), 18);
    const n = daysBetween(today, d18);
    if (n > 30 || n < -60) continue;
    if ((signed.get(key(c.owner, c.id)) ?? []).some((d) => d >= d18)) continue;   // 成年後已本人重簽
    adults.push({ id: c.id, k: key(c.owner, c.id), name: String(c.name || c.id) + whose(c.owner), d18, n });
  }
  const sent18 = [];
  for (const a of adults) {
    if (opt.dryRun) { sent18.push({ ...a, dry: true }); continue; }
    if (!ch || !(await once(db, owner, "consent18", a.k, today))) continue;
    const had = (signed.get(a.k) ?? []).length > 0;
    const r = await send(ch, "arthur", {
      title: `🪪 ${a.name} 即將滿 18 歲，個資同意書請本人重簽`,
      text: `${a.name} 將於 ${roc(a.d18)} 滿 18 歲${a.n > 0 ? `（剩 ${a.n} 天）` : a.n === 0 ? "（今天）" : `（已滿 ${-a.n} 天）`}。\n`
        + (had ? "目前的同意書是成年前由法定代理人簽的，成年後請由本人重新簽署並上傳。" : "目前還沒有上傳任何同意書，成年後請由本人簽署並上傳。")
        + "\n\n客戶管理 → 客戶資料卡 → 個資同意書",
    });
    sent18.push({ ...a, ok: r.ok });
  }
  out.turning18 = sent18;

  // 2. 每月 1 日：未上傳名單
  const unsignedBy = new Map<string, string[]>();
  for (const c of cRes.data ?? []) if (!signed.has(key(c.owner, c.id))) unsignedBy.set(c.owner, [...(unsignedBy.get(c.owner) ?? []), String(c.name || c.id)]);
  const unsigned = [...unsignedBy.values()].flat();
  out.unsigned = Object.fromEntries([...unsignedBy].map(([o, l]) => [agentName.get(o) || o, l.length]));
  if (today.slice(8, 10) === "01" || opt.force) {
    if (opt.dryRun) out.monthly = "would send";
    else if (ch && (opt.force || await once(db, owner, "consent-month", today.slice(0, 7), today))) {
      const r = await send(ch, "arthur", unsigned.length
        ? { title: `📝 個資同意書：還有 ${unsigned.length} 位客戶未上傳`,
            text: `${agents.filter((a) => unsignedBy.has(a.user_id)).map((a) => `**${a.name || "業務員"}（${unsignedBy.get(a.user_id)!.length} 位）**\n${unsignedBy.get(a.user_id)!.join("、")}`).join("\n\n")}\n\n請下次見面時補簽，簽好後在客戶資料卡上傳（燈號會轉綠）。`.slice(0, 3900) }
        : { title: "📝 個資同意書：全部客戶都已上傳", text: "先生，所有客戶的個資同意書都齊了。", color: 0x6cc58f });
      out.monthly = r.ok ? "sent" : `error ${r.status}`;
    }
  }
  out.tax = await taxReminders(db, { owner, ch, today, agents, agentName, clients: cRes.data ?? [], key, opt });
  out.desk = await deskReminders(db, { owner, ch, today, agents, agentName, opt });
  out.pledge = await pledgeWatch(db, { owner, ch, today, agents, agentName, nameOf: new Map((cRes.data ?? []).map((x) => [key(x.owner, x.id), String(x.name || x.id)])), key, opt });
  return out;
}

// ---------- 繳稅提醒 ----------
// 期間遇假日順延；稅目與月份參考財政部、各地方稅務局每年公告
const TAXES = [
  { k: "vehicle", name: "使用牌照稅（自用車）", from: "04-01", to: "04-30", cats: ["vehicle"] },
  { k: "income", name: "綜合所得稅結算申報", from: "05-01", to: "05-31", cats: null },
  { k: "house", name: "房屋稅", from: "05-01", to: "05-31", cats: ["house"] },
  { k: "fuel", name: "汽車燃料使用費（自用）", from: "07-01", to: "07-31", cats: ["vehicle"] },
  { k: "land", name: "地價稅", from: "11-01", to: "11-30", cats: ["house", "land"] },
];
// deno-lint-ignore no-explicit-any
async function taxReminders(db: SupabaseClient, c: any) {
  const { owner, ch, today, agents, agentName, clients, key, opt } = c;
  const y = today.slice(0, 4);
  const due = TAXES.map((t) => {
    const start = `${y}-${t.from}`, end = `${y}-${t.to}`;
    const pre = new Date(Date.parse(end) - 7 * 86400000).toISOString().slice(0, 10);
    const stage = opt.taxTest === t.k ? "start" : today === start ? "start" : today === pre ? "pre" : "";
    return { ...t, start, end, stage };
  }).filter((t) => t.stage);
  if (!due.length) return "none today";
  const ids = agents.map((a: { user_id: string }) => a.user_id);
  const { data: assets, error } = await db.from("fin_assets").select("owner, client_id, category, name, status").in("owner", ids).neq("status", "archived");
  if (error) return { error: error.message };
  const nameOf = new Map(clients.map((x: { owner: string; id: string; name: string }) => [key(x.owner, x.id), String(x.name || x.id)]));
  const res: Record<string, unknown> = {};
  for (const t of due) {
    const byAgent = new Map<string, Map<string, string[]>>();          // 業務員 → 客戶 → 資產名稱
    if (t.cats) for (const a of assets ?? []) {
      if (!t.cats.includes(a.category)) continue;
      const m = byAgent.get(a.owner) ?? new Map(); byAgent.set(a.owner, m);
      const who = nameOf.get(key(a.owner, a.client_id)) ?? a.client_id;
      m.set(who, [...(m.get(who) ?? []), a.name || ""]);
    }
    if (t.cats && !byAgent.size) { res[t.k] = "no clients"; continue; }
    if (opt.dryRun) { res[t.k] = { stage: t.stage, agents: Object.fromEntries([...byAgent].map(([o, m]) => [agentName.get(o) || o, [...m.keys()]])) }; continue; }
    if (!ch || (!opt.taxTest && !(await once(db, owner, "tax", `${t.k}:${t.start}:${t.stage}`, today)))) { res[t.k] = "skipped"; continue; }
    const md = (iso: string) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;
    const head = t.stage === "start" ? `${md(t.start)}～${md(t.end)} 開徵（遇假日順延）` : `${md(t.end)} 截止，還剩 7 天`;
    const body = t.cats
      ? agents.filter((a: { user_id: string }) => byAgent.has(a.user_id)).map((a: { user_id: string; name: string }) => {
          const m = byAgent.get(a.user_id)!;
          return `**${a.name || "業務員"}（${m.size} 位）**\n${[...m].map(([who, list]) => `・${who}${list.filter(Boolean).length ? `：${list.filter(Boolean).join("、")}` : ""}`).join("\n")}`;
        }).join("\n\n")
      : "每一位客戶都要申報（有所得或想退稅）。可以順便提醒客戶：保險費、醫療費、長照特別扣除額的單據。";
    const r = await send(ch, "arthur", { title: `🧾 ${t.name}：${head}`, text: `${body}\n\n請提醒客戶按時繳納，避免滯納金。`.slice(0, 3900) });
    res[t.k] = r.ok ? "sent" : `error ${r.status}`;
  }
  return res;
}

// ---------- 家辦待辦與年度檢視（每天一則，有事才發）----------
// deno-lint-ignore no-explicit-any
async function deskReminders(db: SupabaseClient, c: any) {
  const { owner, ch, today, agents, agentName, opt } = c;
  const ids = agents.map((a: { user_id: string }) => a.user_id);
  const soon = new Date(Date.parse(today) + 3 * 86400000).toISOString().slice(0, 10);
  const [tRes, fRes, aRes, nRes] = await Promise.all([
    db.from("fo_tasks").select("family_id, title, due, assignee, priority").neq("status", "done").in("assignee", ids).lte("due", soon),
    db.from("families").select("id, name, created_by, created_at"),
    db.from("family_agents").select("family_id, user_id"),
    db.from("fo_notes").select("family_id, happened_on").eq("kind", "review"),
  ]);
  const err = [tRes, fRes, aRes, nRes].find((r) => r.error);
  if (err) return { error: err.error!.message };
  const fam = new Map((fRes.data ?? []).map((f) => [f.id, f]));
  const md = (iso: string) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;
  // 待辦：逾期與 3 天內到期
  const tasks = (tRes.data ?? []).sort((x, y) => (x.due < y.due ? -1 : 1));
  // 年度檢視：負責業務員是團隊成員的家族；上次檢視滿 1 年前 30 天提醒、逾期每週一提醒
  const mine = new Set((aRes.data ?? []).filter((a) => ids.includes(a.user_id)).map((a) => a.family_id));
  (fRes.data ?? []).forEach((f) => { if (ids.includes(f.created_by)) mine.add(f.id); });
  const last = new Map<string, string>();
  (nRes.data ?? []).forEach((n) => { if (!last.get(n.family_id) || n.happened_on > last.get(n.family_id)!) last.set(n.family_id, n.happened_on); });
  const monday = new Date(Date.parse(today)).getUTCDay() === 1;
  const reviews = [...mine].map((id) => {
    const l = last.get(id);
    if (!l) return null;
    const due = new Date(Date.parse(l) + 365 * 86400000).toISOString().slice(0, 10);
    const left = Math.round((Date.parse(due) - Date.parse(today)) / 86400000);
    return (left === 30 || left === 0 || (left < 0 && monday)) ? { name: fam.get(id)?.name ?? "", due, left } : null;
  }).filter(Boolean) as { name: string; due: string; left: number }[];
  if (!tasks.length && !reviews.length) return "nothing";
  if (opt.dryRun) return { tasks: tasks.length, reviews };
  if (!ch || !(await once(db, owner, "desk", today, today))) return "skipped";
  const lines: string[] = [];
  if (tasks.length) {
    lines.push(`**📌 待辦（${tasks.length} 項）**`);
    tasks.slice(0, 25).forEach((t) => lines.push(`・${t.due < today ? `🔴 逾期 ${md(t.due)}` : `🟡 ${md(t.due)} 到期`}｜${fam.get(t.family_id)?.name ?? ""}｜${t.title}${ids.length > 1 ? `（${agentName.get(t.assignee) ?? ""}）` : ""}`));
  }
  if (reviews.length) {
    lines.push("", "**🔁 年度檢視**");
    reviews.forEach((r) => lines.push(`・${r.name}：${r.left > 0 ? `${md(r.due)} 滿一年，還有 ${r.left} 天` : r.left === 0 ? "今天滿一年" : `已逾期 ${-r.left} 天`}`));
  }
  const r = await send(ch, "arthur", { title: "🏛 家辦追蹤提醒", text: lines.join("\n").slice(0, 3900) });
  return r.ok ? "sent" : `error ${r.status}`;
}

// ---------- 質押維持率 ----------
// 維持率＝擔保品現值 ÷ 借款本金（同一客戶、同一銀行的質借合併計算，與銀行整戶計算一致）
// 擔保品：基金用東石診股最新公告淨值 × 單位數；其他用最近一筆估值；外幣用最新匯率換成台幣
const STOCK_SITE = "https://eastonesd.github.io/eastone.stock/";
// deno-lint-ignore no-explicit-any
async function pledgeWatch(db: SupabaseClient, c: any) {
  const { owner, ch, today, agents, agentName, nameOf, key, opt } = c;
  const ids = agents.map((a: { user_id: string }) => a.user_id);
  const { data: loans, error } = await db.from("fin_liabilities").select("id, owner, client_id, name, institution, currency, margin_call, margin_restore, status")
    .in("owner", ids).eq("category", "securities_loan").neq("status", "archived");
  if (error) return { error: error.message };
  if (!loans?.length) return "no loans";
  const loanIds = loans.map((l) => l.id);
  const [bRes, kRes, fxRes] = await Promise.all([
    db.from("fin_liability_balances").select("liability_id, as_of, principal, created_at").in("liability_id", loanIds),
    db.from("fin_collateral_links").select("liability_id, asset_id").in("liability_id", loanIds),
    db.from("fin_fx_quotes").select("currency, quote_date, rate, owner").order("quote_date", { ascending: false }).limit(500),
  ]);
  const assetIds = [...new Set((kRes.data ?? []).map((k) => k.asset_id))];
  if (!assetIds.length) return "no collateral links";
  const [aRes, vRes] = await Promise.all([
    db.from("fin_assets").select("id, owner, name, category, identifier, currency, quantity, status, meta").in("id", assetIds),
    db.from("fin_asset_values").select("asset_id, as_of, value, created_at").in("asset_id", assetIds).order("as_of", { ascending: false }),
  ]);
  // 東石診股基金淨值
  const nav = new Map<string, { nav: number; date: string; currency: string }>();
  try {
    const r = await fetch(STOCK_SITE + "data/funds/index.json", { signal: AbortSignal.timeout(20_000) });
    const j = await r.json();
    const col = (n: string) => j.columns.indexOf(n);
    for (const f of j.funds) nav.set(f[col("id")], { nav: Number(f[col("nav")]), date: String(f[col("date")]), currency: String(f[col("currency")]) });
  } catch (e) { console.error("fund index", e); }
  const fx = (ccy: string, own: string) => {
    if (ccy === "TWD") return 1;
    const q = (fxRes.data ?? []).find((x) => x.currency === ccy && (!x.owner || x.owner === own));
    return q ? Number(q.rate) : null;
  };
  const lastBal = (id: string) => (bRes.data ?? []).filter((b) => b.liability_id === id).sort((a, b) => (a.as_of === b.as_of ? (a.created_at < b.created_at ? 1 : -1) : (a.as_of < b.as_of ? 1 : -1)))[0];
  const lastVal = (id: string) => (vRes.data ?? []).find((v) => v.asset_id === id && v.value !== null);
  const asset = new Map((aRes.data ?? []).map((a) => [a.id, a]));
  // 分組：同一業務員、同一客戶、同一銀行
  const groups = new Map<string, typeof loans>();
  for (const l of loans) { const g = `${l.owner}|${l.client_id}|${l.institution}`; groups.set(g, [...(groups.get(g) ?? []), l]); }
  const results: Record<string, unknown>[] = [];
  const alerts: { level: string; text: string }[] = [];
  for (const [g, ls] of groups) {
    const [own, cid, inst] = g.split("|");
    let loanTwd = 0, okLoans = true;
    for (const l of ls) { const b = lastBal(l.id); const r = fx(l.currency, own); if (!b || r === null) { okLoans = false; break; } loanTwd += Number(b.principal) * r; }
    const coll = [...new Set((kRes.data ?? []).filter((k) => ls.some((l) => l.id === k.liability_id)).map((k) => k.asset_id))];
    let collTwd = 0, okColl = coll.length > 0; const parts: { name: string; twd: number; src: string }[] = [];
    for (const id of coll) {
      const a = asset.get(id); if (!a || a.status === "archived") continue;
      const n = a.category === "fund" && a.identifier ? nav.get(a.identifier) : undefined;
      let v: number | null = null, src = "";
      if (n && n.nav > 0 && a.quantity != null && n.currency === a.currency) { v = Number(a.quantity) * n.nav; src = `淨值 ${n.date}`; }
      else { const lv = lastVal(id); if (lv) { v = Number(lv.value); src = `估值 ${lv.as_of}`; } }
      const r = fx(a.currency, own);
      if (v === null || r === null) { okColl = false; continue; }
      collTwd += v * r; parts.push({ name: a.name, twd: Math.round(v * r), src });
    }
    if (!okLoans || !okColl || loanTwd <= 0) { results.push({ group: g, skipped: "資料不足" }); continue; }
    const ratio = Math.round(collTwd / loanTwd * 10000) / 100;
    const call = Number(ls.find((l) => l.margin_call != null)?.margin_call ?? 130);
    const restore = Number(ls.find((l) => l.margin_restore != null)?.margin_restore ?? (call + 10));
    const detail = { ratio, collateral: Math.round(collTwd), loans: Math.round(loanTwd), call, restore, at: today, parts };
    if (!opt.dryRun) await db.from("fin_liabilities").update({ est_ratio: ratio, est_at: today, est_detail: detail }).in("id", ls.map((l) => l.id));
    const level = ratio < call ? "red" : ratio < call + 5 ? "yellow" : "ok";
    const who = nameOf.get(key(own, cid)) ?? cid;
    results.push({ client: who, inst, ratio, level });
    if (level === "ok") continue;
    const repay = Math.max(0, loanTwd - collTwd / (restore / 100));
    const add = Math.max(0, loanTwd * restore / 100 - collTwd);
    const room = (1 - (call / 100) * loanTwd / collTwd) * 100;
    const wan = (x: number) => `${Math.round(x / 1e4).toLocaleString("zh-TW")} 萬`;
    alerts.push({ level, text: [
      `**${level === "red" ? "🔴" : "🟡"} ${ratio}%｜${who}${own !== owner && agentName.get(own) ? `（${agentName.get(own)}的客戶）` : ""}・${inst}**`,
      level === "red" ? `已低於追繳線 ${call}%，銀行可能要求補足到 ${restore}%。` : `距離追繳線 ${call}% 不到 5 個百分點。`,
      `擔保品約 ${wan(collTwd)}，借款本金約 ${wan(loanTwd)}；回到 ${restore}% 要還款約 ${wan(repay)}，或補擔保品約 ${wan(add)}。`,
      room > 0 ? `擔保品再跌約 ${room.toFixed(1)}% 會碰到追繳線。` : undefined,
    ].filter((x) => x !== undefined).join("\n") });
  }
  // 每天最多一則：所有需要注意的客戶合併成一則通知（主人 115/12/03：一直發會煩）
  if (alerts.length && !opt.dryRun && ch && await once(db, owner, "pledge-day", today, today)) {
    const red = alerts.filter((a) => a.level === "red").length;
    alerts.sort((a, b) => (a.level === b.level ? 0 : a.level === "red" ? -1 : 1));
    await send(ch, "arthur", {
      title: `${red ? "🔴" : "🟡"} 質押維持率：${red ? `${red} 位低於追繳線` : ""}${red && alerts.length > red ? "、" : ""}${alerts.length > red ? `${alerts.length - red} 位接近追繳線` : ""}`,
      text: `${alerts.map((a) => a.text).join("\n\n")}\n\n東石依最新淨值與匯率估算，實際以銀行通知為準。`.slice(0, 3900),
      color: red ? 0xd9534f : 0xffc400,
    });
  }
  return results;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = adminClient();
  const { data: allowed } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!allowed) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  return json(await consentReminders(db, { force: body.force === true, dryRun: body.dry_run === true, taxTest: body.tax_test ? String(body.tax_test) : undefined }));
});
