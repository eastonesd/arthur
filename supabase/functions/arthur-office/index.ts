// ============================================================
// A.R.T.H.U.R. 家辦例行提醒（arthur-office）：個資同意書、繳稅
// 讀東石家族辦公室的 clients、client_consents，送到 Discord 的 A.R.T.H.U.R. 頻道（arthur_discord.channels.arthur）
// 範圍：主人是團隊主管（team_members.role = manager）時，涵蓋整個團隊成員的客戶，並標示是誰的客戶
//   1. 未成年客戶滿 18 歲前 30 天：提醒請本人重簽（成年前由法定代理人簽的不算）；每位客戶只通知一次
//   2. 每月 1 日：彙整還沒上傳同意書的客戶名單
//   3. 繳稅提醒（依資產負債 fin_assets）：開徵首日、截止前 7 天各通知一次，列出要繳的客戶
//      牌照稅 4 月（車輛）、房屋稅 5 月（房屋）、綜所稅 5 月（全部客戶，只發一則總提醒）、燃料費 7 月（車輛）、地價稅 11 月（房屋、土地）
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
  const { data } = await db.from("arthur_discord").select("owner, channels").eq("owner", hub.owner).maybeSingle();
  return data ?? { owner: hub.owner, channels: {} };
}
async function send(channelId: string, _kind: string, e: { title: string; text?: string; color?: number }) {
  const r = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
    method: "POST", headers: { Authorization: `Bot ${BOT()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ embeds: [{ title: e.title.slice(0, 256), description: e.text?.slice(0, 4000), color: e.color ?? 0xf5b43a,
      author: { name: "A.R.T.H.U.R.", icon_url: "https://eastonesd.github.io/arthur/assets/projects/arthur.png" },
      footer: { text: "A.R.T.H.U.R." }, timestamp: new Date().toISOString() }] }),
  });
  return { ok: r.ok, status: r.status };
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
  const owner = link.owner, ch = (link.channels ?? {}).arthur as string | undefined;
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

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = adminClient();
  const { data: allowed } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!allowed) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  return json(await consentReminders(db, { force: body.force === true, dryRun: body.dry_run === true, taxTest: body.tax_test ? String(body.tax_test) : undefined }));
});
