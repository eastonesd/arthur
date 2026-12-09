// ============================================================
// 亞瑟讀懂客戶（主人 115/12/08）：每天 08:05 私訊「今天的客戶功課」
//  ・保單週年（7 天內；年繳的順便提醒保費）
//  ・客戶生日（7 天內，今天的已在早安簡報）
//  ・理賠追蹤（arthur_claims 未結案、超過 7 天沒進度）
//  ・產險續保（到期前 90／30 天、14 天內每天）／保單健診（生日月前一個月）：東石家辦控制台同步的 arthur_svc
//  ・久未聯絡（週一才列，最久沒聯絡的 2 位；依 arthur_contacts、上次健診日；都沒有紀錄的也算）
// 結果同時存進 arthur_client_due，給亞瑟對話查。
// 排程帶 x-cron-token；body {dry_run:true} 只回報不發送。
// ============================================================
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.117.3";

const MAIN = "0d71bf91-b41e-4410-ad1e-cf973cd15e0a";
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
const DAY = 86400_000;
const tp = () => new Date(Date.now() + 8 * 3600_000);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const md = (s: string) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const money = (n: number) => Math.round(n).toLocaleString("en-US");

// 下一個「月/日」落在今天起 0..within 天內，回傳那天（YYYY-MM-DD）與相差天數
function nextMd(dateIso: string, today: string, within: number) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(dateIso || "")) return null;
  const y = +today.slice(0, 4);
  for (const yy of [y, y + 1]) {
    let d = `${yy}-${dateIso.slice(5, 10)}`;
    if (d.endsWith("02-29") && isNaN(Date.parse(d))) d = `${yy}-02-28`;
    const n = daysBetween(today, d);
    if (n >= 0 && n <= within) return { day: d, n };
  }
  return null;
}
const when = (n: number, day: string) => (n === 0 ? "今天" : n === 1 ? "明天" : `${n} 天後（${md(day)}）`);

type Item = { kind: string; name: string; text: string; n: number };

async function compute(db: SupabaseClient, owner: string) {
  const now = tp(), today = iso(now), monday = now.getUTCDay() === 1;
  const [cl, ct, cm, svc] = await Promise.all([
    db.from("clients").select("data, created_at").eq("owner", owner),
    db.from("arthur_contacts").select("client_name, client_id, kind, happened_on").eq("owner", owner),
    db.from("arthur_claims").select("client_name, what, insurer, opened_on, last_update_on").eq("owner", owner).eq("status", "open"),
    db.from("arthur_svc").select("items, at").eq("owner", owner).maybeSingle(),
  ]);
  const items: Item[] = [];
  const lastContact = new Map<string, string>();
  for (const c of ct.data ?? []) if ((lastContact.get(c.client_name) ?? "") < c.happened_on) lastContact.set(c.client_name, c.happened_on);
  const unseen: { name: string; last: string; days: number }[] = [];

  for (const row of cl.data ?? []) {
    const d = (row.data ?? {}) as Record<string, any>, name = String(d.name ?? "").trim();
    if (!name) continue;
    const pols = Array.isArray(d.policies) ? d.policies : [];
    let active = false;
    for (const p of pols) {
      const life = p?.life ?? {}, st = life.status;
      if (st && st !== "正常" && st !== "繳清") continue;
      active = true;
      const a = nextMd(String(life.effective_date ?? ""), today, 7);
      if (!a) continue;
      const years = +a.day.slice(0, 4) - +String(life.effective_date).slice(0, 4);
      if (years < 1) continue;
      const fee = st === "正常" && life.pay_mode === "年繳" && Number(p.total_premium) > 0 ? `，年繳保費 ${p.currency && p.currency !== "TWD" ? p.currency + " " : "NT$ "}${money(Number(p.total_premium))}` : "";
      items.push({ kind: "週年", name, n: a.n, text: `${name}「${p.main_name || "保單"}」${when(a.n, a.day)}滿 ${years} 週年${fee}` });
    }
    const b = nextMd(String(d.birthday ?? ""), today, 7);
    if (b && b.n >= 1) items.push({ kind: "生日", name, n: b.n, text: `${name} ${when(b.n, b.day)}生日` });
    if (active) {
      const last = [lastContact.get(name), /^\d{4}-\d{2}-\d{2}/.test(d.last_checkup ?? "") ? String(d.last_checkup).slice(0, 10) : ""].filter(Boolean).sort().pop() || "";
      const days = last ? daysBetween(last, today) : 9999;
      if (days >= 180) unseen.push({ name, last, days });
    }
  }
  for (const c of cm.data ?? []) {
    const idle = daysBetween(c.last_update_on, today);
    if (idle >= 7) items.push({ kind: "理賠", name: c.client_name, n: -idle, text: `${c.client_name} 的理賠（${c.what}${c.insurer ? `，${c.insurer}` : ""}）已 ${idle} 天沒有進度` });
  }
  // 續保：到期前 90、30 天各提醒一次，14 天內每天提醒；健診：健診月第一天、月中各一次（主人 115/12/09）
  // 控制台存的 n 是當時算的，扣掉經過的天數才是今天的
  const aged = svc.data?.at ? daysBetween(iso(new Date(Date.parse(svc.data.at) + 8 * 3600_000)), today) : 0;
  for (const x of ((svc.data?.items ?? []) as { kind: string; n: number; name: string; when: string; what: string }[])) {
    const n = x.n - aged;
    if ((x.kind === "renew" && (n <= 14 || n === 30 || n === 90)) || (x.kind === "check" && (n === 0 || n === -15)) || (x.kind === "tax" && n <= 7))
      items.push({ kind: x.kind === "renew" ? "續保" : x.kind === "check" ? "健診" : "稅務", name: x.name, n, text: `${x.name}：${x.what}（${x.when}）` });
  }
  // 服務追蹤（主人 115/12/09）：依服務紀錄（日日「業務熊」或家辦手動）提醒後續
  const openClaim = new Set((cm.data ?? []).map((c) => c.client_name));
  const byClient = new Map<string, { kind: string; happened_on: string; client_name: string }[]>();
  for (const c of (ct.data ?? []) as { client_name: string; client_id: string | null; kind: string; happened_on: string }[]) {
    if (!c.client_name || c.happened_on > today) continue;
    const k = c.client_id || c.client_name; (byClient.get(k) ?? byClient.set(k, []).get(k)!).push(c);
  }
  for (const list of byClient.values()) {
    list.sort((a, b) => a.happened_on.localeCompare(b.happened_on));
    const last = list[list.length - 1], name = last.client_name, d = daysBetween(last.happened_on, today), on = md(last.happened_on);
    const push = (text: string) => items.push({ kind: "服務追蹤", name, n: -d, text });
    if (last.kind === "理賠" && !openClaim.has(name) && d >= 14 && d <= 60 && d % 7 === 0) push(`${name} ${on} 理賠送件已 ${d} 天，要不要追一下進度`);
    else if ((last.kind === "契變" || last.kind === "解約") && d === 7) push(`${name} ${on} 辦的${last.kind}已一週，確認一下是否完成`);
    else if (last.kind === "簽約" && (d === 14 || d === 30)) push(`${name} ${on} 簽約已 ${d} 天，${d === 14 ? "確認核保進度" : "確認保單是否寄達、有無問題"}`);
    else if (last.kind === "面談" && (d === 3 || d === 14)) push(`${name} ${on} 面談後 ${d} 天，${d === 3 ? "可以傳個訊息跟進" : "還沒有後續，要不要再約"}`);
    for (const x of list) if ((x.kind === "保單健診" || x.kind === "資產健診") && [358, 365].includes(daysBetween(x.happened_on, today)) && !list.some((y) => y.kind === x.kind && y.happened_on > x.happened_on))
      items.push({ kind: "服務追蹤", name, n: 0, text: `${name} ${md(x.happened_on)} 做的${x.kind}${daysBetween(x.happened_on, today) === 365 ? "今天滿一年" : "下週滿一年"}，可以再約` });
  }
  unseen.sort((a, b) => b.days - a.days);
  if (monday) for (const u of unseen.slice(0, 2)) items.push({ kind: "久未聯絡", name: u.name, n: 0, text: `${u.name} ${u.days >= 9999 ? "還沒有聯絡紀錄" : `已 ${Math.floor(u.days / 30)} 個月沒聯絡`}` });
  items.sort((a, b) => a.n - b.n);
  // 金流（主人 115/12/08）：本月銀行自動記帳
  const { data: tx } = await db.from("arthur_tx").select("amount, direction, category, occurred_on").eq("owner", owner).gte("occurred_on", `${today.slice(0, 7)}-01`).in("direction", ["in", "out"]);
  const yest = iso(new Date(now.getTime() - DAY)), rows = (tx ?? []) as { amount: number; direction: string; category: string | null; occurred_on: string }[];
  const sum = (f: (r: typeof rows[0]) => boolean) => rows.filter(f).reduce((s, r) => s + Number(r.amount || 0), 0);
  const cat: Record<string, number> = {};
  for (const r of rows.filter((x) => x.direction === "out")) cat[r.category || "其他"] = (cat[r.category || "其他"] ?? 0) + Number(r.amount || 0);
  const cash = rows.length ? {
    yIn: sum((r) => r.direction === "in" && r.occurred_on === yest), yOut: sum((r) => r.direction === "out" && r.occurred_on === yest),
    mIn: sum((r) => r.direction === "in"), mOut: sum((r) => r.direction === "out"),
    top: Object.entries(cat).sort((a, b) => b[1] - a[1]).slice(0, 3),
  } : null;
  return { items, unseenCount: unseen.length, svcAt: svc.data?.at ?? null, cash };
}

function message(r: Awaited<ReturnType<typeof compute>>) {
  if (!r.items.length && !r.cash) return "";
  const order = ["理賠", "服務追蹤", "續保", "週年", "生日", "健診", "稅務", "久未聯絡"], icon: Record<string, string> = { 理賠: "🩺", 服務追蹤: "📋", 續保: "🚗", 週年: "📜", 生日: "🎂", 健診: "🔍", 稅務: "🧾", 久未聯絡: "📞" };
  const lines = [r.items.length ? "先生，今天的客戶功課：" : "先生，早安。"];
  if (!r.items.length) lines.push("今天沒有需要處理的客戶事項。");
  for (const k of order) {
    const g = r.items.filter((x) => x.kind === k);
    if (!g.length) continue;
    lines.push("", `${icon[k]} ${k}`, ...g.slice(0, 6).map((x) => `・${x.text}`));
    if (g.length > 6) lines.push(`・…另有 ${g.length - 6} 項`);
  }
  if (r.cash) {
    const f = (n: number) => `NT$ ${Math.round(n).toLocaleString("en-US")}`;
    lines.push("", "💰 金流", `・昨天：收入 ${f(r.cash.yIn)}、支出 ${f(r.cash.yOut)}`, `・本月：收入 ${f(r.cash.mIn)}、支出 ${f(r.cash.mOut)}`);
    if (r.cash.top.length) lines.push(`・本月花最多：${r.cash.top.map(([k, v]) => `${k} ${f(v)}`).join("、")}`);
  }
  lines.push("", "聯絡過誰、理賠有進度，直接跟我說一聲，我幫您記下。");
  return lines.join("\n");
}

async function dm(db: SupabaseClient, owner: string, text: string) {
  const bot = Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
  const { data: d } = await db.from("arthur_discord").select("discord_user_id").eq("owner", owner).maybeSingle();
  if (!bot || !d?.discord_user_id) return false;
  const H = { Authorization: `Bot ${bot}`, "Content-Type": "application/json" };
  const ch = await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: H, body: JSON.stringify({ recipient_id: d.discord_user_id }) });
  if (!ch.ok) return false;
  const id = (await ch.json()).id;
  for (let i = 0; i < text.length; i += 1900) {
    const r = await fetch(`https://discord.com/api/v10/channels/${id}/messages`, { method: "POST", headers: H, body: JSON.stringify({ content: text.slice(i, i + 1900) }) });
    if (!r.ok) return false;
  }
  return true;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const r = await compute(db, MAIN), text = message(r), today = iso(tp());
  await db.from("arthur_client_due").upsert({ owner: MAIN, items: r.items, at: new Date().toISOString() });
  if (body.dry_run) return json({ preview: text, count: r.items.length, unseen: r.unseenCount });
  if (!text) return json({ result: "nothing" });
  const { error } = await db.from("jarvis_push_log").insert({ owner: MAIN, kind: "clients", ref: today, sent_on: today });
  if (error) return json({ result: "already sent" });
  const sent = await dm(db, MAIN, text);
  if (!sent) await db.from("jarvis_push_log").delete().match({ owner: MAIN, kind: "clients", ref: today, sent_on: today });
  return json({ result: sent ? "sent" : "discord failed", count: r.items.length });
});
