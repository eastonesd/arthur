// ============================================================
// A.R.T.H.U.R. 個資同意書提醒（arthur-consent）
// 讀東石家族辦公室的 clients、client_consents，送到 Discord 的 A.R.T.H.U.R. 頻道（arthur_discord.channels.arthur）
//   1. 未成年客戶滿 18 歲前 30 天：提醒請本人重簽（成年前由法定代理人簽的不算）；每位客戶只通知一次
//   2. 每月 1 日：彙整還沒上傳同意書的客戶名單
// 排程：每天 09:05（台北）帶 x-cron-token 呼叫；body {force:true} 立即送月彙整、{dry_run:true} 只回報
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

async function consentReminders(db: SupabaseClient, opt: { force?: boolean; dryRun?: boolean } = {}) {
  const link = await getLink(db);
  if (!link) return { error: "no owner" };
  const owner = link.owner, ch = (link.channels ?? {}).arthur as string | undefined;
  const today = tpeToday();
  const [cRes, kRes] = await Promise.all([
    db.from("clients").select("id, name:data->>name, birthday:data->>birthday").eq("owner", owner),
    db.from("client_consents").select("client_id, created_at").eq("owner", owner),
  ]);
  if (cRes.error || kRes.error) return { error: (cRes.error || kRes.error)!.message };
  const signed = new Map<string, string[]>();
  for (const k of kRes.data ?? []) {
    const day = new Date(Date.parse(k.created_at) + 8 * 3600_000).toISOString().slice(0, 10);
    signed.set(k.client_id, [...(signed.get(k.client_id) ?? []), day]);
  }
  const out: Record<string, unknown> = { today, channel: !!ch };

  // 1. 滿 18 歲前 30 天（含已滿 18 歲但還沒重簽的，最多追 60 天）
  const adults: { id: string; name: string; d18: string; n: number }[] = [];
  for (const c of cRes.data ?? []) {
    const b = String(c.birthday ?? "");
    if (!/^\d{4}-\d{2}-\d{2}/.test(b)) continue;
    const d18 = addYearsIso(b.slice(0, 10), 18);
    const n = daysBetween(today, d18);
    if (n > 30 || n < -60) continue;
    if ((signed.get(c.id) ?? []).some((d) => d >= d18)) continue;   // 成年後已本人重簽
    adults.push({ id: c.id, name: String(c.name || c.id), d18, n });
  }
  const sent18 = [];
  for (const a of adults) {
    if (opt.dryRun) { sent18.push({ ...a, dry: true }); continue; }
    if (!ch || !(await once(db, owner, "consent18", a.id, today))) continue;
    const had = (signed.get(a.id) ?? []).length > 0;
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
  const unsigned = (cRes.data ?? []).filter((c) => !signed.has(c.id)).map((c) => String(c.name || c.id));
  out.unsigned = unsigned.length;
  if (today.slice(8, 10) === "01" || opt.force) {
    if (opt.dryRun) out.monthly = "would send";
    else if (ch && (opt.force || await once(db, owner, "consent-month", today.slice(0, 7), today))) {
      const r = await send(ch, "arthur", unsigned.length
        ? { title: `📝 個資同意書：還有 ${unsigned.length} 位客戶未上傳`, text: `${unsigned.join("、")}\n\n請下次見面時補簽，簽好後在客戶資料卡上傳（燈號會轉綠）。`.slice(0, 3900) }
        : { title: "📝 個資同意書：全部客戶都已上傳", text: "先生，所有客戶的個資同意書都齊了。", color: 0x6cc58f });
      out.monthly = r.ok ? "sent" : `error ${r.status}`;
    }
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = adminClient();
  const { data: allowed } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!allowed) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  return json(await consentReminders(db, { force: body.force === true, dryRun: body.dry_run === true }));
});
