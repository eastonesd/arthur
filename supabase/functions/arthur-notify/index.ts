// A.R.T.H.U.R. 通用推播：排程任務（例如接案平台收信摘要）用；只私訊 Discord（主人 115/12/03 起不再用 LINE）
// POST，header x-cron-token，body { text, owner? }，owner 省略則推給主帳號
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
const MAIN = "0d71bf91-b41e-4410-ad1e-cf973cd15e0a";
// Discord 私訊主人
async function dmOwner(db: any, owner: string, text: string): Promise<boolean> {
  const bot = Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
  const { data: d } = await db.from("arthur_discord").select("discord_user_id").eq("owner", owner).maybeSingle();
  if (!bot || !d?.discord_user_id) return false;
  const H = { Authorization: `Bot ${bot}`, "Content-Type": "application/json" };
  const dm = await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: H, body: JSON.stringify({ recipient_id: d.discord_user_id }) });
  if (!dm.ok) return false;
  const ch = (await dm.json()).id;
  for (let i = 0; i < text.length; i += 1900) {
    const r = await fetch(`https://discord.com/api/v10/channels/${ch}/messages`, { method: "POST", headers: H, body: JSON.stringify({ content: text.slice(i, i + 1900) }) });
    if (!r.ok) return false;
  }
  return true;
}
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const text = String(body.text ?? "").trim();
  if (!text) return json({ error: "empty text" }, 400);
  const ok2 = await dmOwner(db, body.owner || MAIN, text);
  return json({ status: ok2 ? 200 : 502, body: ok2 ? "sent" : "discord dm failed", via: "discord" }, ok2 ? 200 : 502);
});
