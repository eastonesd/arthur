// ============================================================
// 日日的通知（115/12/08）
//  task "change"：資料庫觸發器送來的行程變動
//    東逵（或亞瑟）新增／修改／刪除 → 推播到以萍的手機
//    以萍新增／修改／刪除 → Discord 私訊東逵
//  task "tick"（每 5 分鐘）：
//    以萍的、兩人的行程 → 開始前 remind_min 分鐘推播給以萍
//    東逵的行程若改過提醒時間（不是 30 分）→ 到點 Discord 私訊（30 分鐘的由 jarvis-line 發）
// 驗證：x-cron-token。推播金鑰沿用 jarvis_vapid。
// ============================================================
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.117.3";
import webpush from "npm:web-push@3.6.7";

const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
const tp = () => new Date(Date.now() + 8 * 3600_000);
const md = (s: string) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
const hm = (t?: string | null) => (t ? String(t).slice(0, 5) : "");

async function members(db: SupabaseClient) {
  const { data } = await db.from("cal_members").select("user_id, code, name").eq("calendar", "home");
  return (data ?? []) as { user_id: string; code: string; name: string }[];
}
async function push(db: SupabaseClient, userId: string, title: string, body: string, tag: string) {
  const { data: subs } = await db.from("cal_push_subs").select("endpoint, p256dh, auth").eq("user_id", userId);
  if (!subs?.length) return { sent: 0 };
  const { data: k } = await db.from("jarvis_vapid").select("public_key, private_key").eq("id", 1).single();
  webpush.setVapidDetails("https://eastonesd.github.io/arthur/", k!.public_key, k!.private_key);
  let sent = 0;
  for (const s of subs) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title, body, tag, url: "./" }), { TTL: 3600 }); sent++; }
    catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("cal_push_subs").delete().eq("endpoint", s.endpoint); else console.error("push", e?.statusCode); }
  }
  return { sent };
}
async function dm(db: SupabaseClient, owner: string, text: string) {
  const bot = Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
  const { data: d } = await db.from("arthur_discord").select("discord_user_id").eq("owner", owner).maybeSingle();
  if (!bot || !d?.discord_user_id) return false;
  const H = { Authorization: `Bot ${bot}`, "Content-Type": "application/json" };
  const ch = await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: H, body: JSON.stringify({ recipient_id: d.discord_user_id }) });
  if (!ch.ok) return false;
  const r = await fetch(`https://discord.com/api/v10/channels/${(await ch.json()).id}/messages`, { method: "POST", headers: H, body: JSON.stringify({ content: text.slice(0, 1900) }) });
  return r.ok;
}

async function change(db: SupabaseClient, b: Record<string, any>) {
  const ms = await members(db), dong = ms.find((m) => m.code === "dong"), ping = ms.find((m) => m.code === "ping");
  const actor = ms.find((m) => m.user_id === b.actor);
  const what = `${b.day ? md(String(b.day)) : ""}${b.time ? ` ${hm(b.time)}` : ""} ${b.title ?? ""}${b.place ? `（${b.place}）` : ""}`.trim();
  if (actor?.code === "ping" && dong) return { dm: await dm(db, dong.user_id, `📅 以萍${b.action}了行程：${what}`) };
  if (ping) return { push: await push(db, ping.user_id, `${actor ? "東逵" : "亞瑟"}${b.action}了行程`, what, `chg-${b.day}-${b.title}`) };
  return { result: "no one" };
}

async function tick(db: SupabaseClient) {
  const now = tp(), today = now.toISOString().slice(0, 10), m = now.getUTCHours() * 60 + now.getUTCMinutes();
  const ms = await members(db), dong = ms.find((x) => x.code === "dong"), ping = ms.find((x) => x.code === "ping");
  // 提前一天的提醒也要算到：查今天與明天
  const tomorrow = new Date(now.getTime() + 86400_000).toISOString().slice(0, 10);
  const { data: evs } = await db.from("cal_events").select("id, who, title, day, start_time, place, remind_min, all_day").eq("calendar", "home").in("day", [today, tomorrow]);
  const out: unknown[] = [];
  for (const e of evs ?? []) {
    if (!e.start_time || e.all_day || e.remind_min == null || e.remind_min < 0) continue;
    const start = (e.day === today ? 0 : 1440) + +String(e.start_time).slice(0, 2) * 60 + +String(e.start_time).slice(3, 5);
    const left = start - m;
    if (!(left <= e.remind_min && left > e.remind_min - 5)) continue;
    const when = left >= 60 ? (left >= 1440 ? "明天" : `${Math.round(left / 60 * 10) / 10} 小時後`) : `${left} 分鐘後`;
    const body = `${when}・${hm(e.start_time)} ${e.title}${e.place ? `（${e.place}）` : ""}`;
    if (ping && (e.who === "ping" || e.who === "both")) {
      const { error } = await db.from("jarvis_push_log").insert({ owner: ping.user_id, kind: "cal-remind", ref: e.id, sent_on: e.day });
      if (!error) out.push({ ping: e.title, ...(await push(db, ping.user_id, "日日提醒", body, `rem-${e.id}`)) });
    }
    if (dong && (e.who === "dong" || e.who === "both") && e.remind_min !== 30) {
      const { error } = await db.from("jarvis_push_log").insert({ owner: dong.user_id, kind: "cal-remind", ref: e.id, sent_on: e.day });
      if (!error) out.push({ dong: e.title, dm: await dm(db, dong.user_id, `⏰ 先生，${body}`) });
    }
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  try {
    if (body.task === "change") return json(await change(db, body));
    return json({ tick: await tick(db) });
  } catch (e) { console.error(e); return json({ error: String(e) }, 500); }
});
