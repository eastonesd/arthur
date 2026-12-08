// ============================================================
// 亞瑟的備份（主人 115/12/08）
// 每月 1 日排程：把亞瑟的身份檔、記憶、決策日記、家族記憶冊、做過的事、對話紀錄
// 打包成一個 JSON 檔，用 Discord 私訊傳給主人本人（只有他看得到）。
// 驗證：x-cron-token（vault reminder_cron_token）。Secrets：DISCORD_BOT_TOKEN
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
function admin() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
const H = { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN") ?? ""}` };

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = admin();
  const tok = req.headers.get("x-cron-token");
  if (tok === null) return json({ error: "unauthorized" }, 401);
  const { data: ok } = await db.rpc("check_reminder_token", { t: tok });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));

  const identity = await fetch("https://raw.githubusercontent.com/eastonesd/arthur/main/identity/ARTHUR.md").then((r) => r.text()).catch(() => "");
  const { data: brains } = await db.from("arthur_brain").select("owner, dm_channel");
  const out: Record<string, unknown>[] = [];
  for (const b of brains ?? []) {
    const q = (t: string, order: string, limit = 5000) => db.from(t).select("*").eq("owner", b.owner).order(order).limit(limit).then((r) => r.data ?? []);
    const [memory, decisions, family, timeline, actions, chat] = await Promise.all([
      q("arthur_memory", "created_at"), q("arthur_decisions", "created_at"), q("arthur_family", "created_at"),
      q("arthur_timeline", "created_at"), q("arthur_actions", "at"), q("arthur_chat", "at"),
    ]);
    const now = new Date(Date.now() + 8 * 3600_000);
    const roc = `${now.getUTCFullYear() - 1911}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;
    const pack = { exported_at: new Date().toISOString(), note: "亞瑟的完整備份。請存在自己的電腦，不要分享。", identity, memory, decisions, family, timeline, actions, chat };
    const counts = { memory: memory.length, decisions: decisions.length, family: family.length, timeline: timeline.length, actions: actions.length, chat: chat.length };
    if (body.dry_run || !b.dm_channel) { out.push({ owner: b.owner, counts, sent: false }); continue; }
    const fd = new FormData();
    fd.append("payload_json", JSON.stringify({ content: `先生，這是本月亞瑟的備份：${counts.memory} 則記憶、${counts.decisions} 個決定、${counts.family} 位家人、${counts.timeline} 件家族大事。請下載存在自己的電腦。` }));
    fd.append("files[0]", new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" }), `亞瑟備份_${roc}.json`);
    const r = await fetch(`https://discord.com/api/v10/channels/${b.dm_channel}/messages`, { method: "POST", headers: H, body: fd });
    await db.from("arthur_actions").insert({ owner: b.owner, channel: "Discord", action: "每月備份", detail: counts, confirmed: true, result: r.ok ? "完成" : `失敗 ${r.status}` });
    out.push({ owner: b.owner, counts, sent: r.ok });
  }
  return json({ backup: out });
});
