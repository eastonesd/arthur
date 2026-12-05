// A.R.T.H.U.R. Discord 頻道管理（x-cron-token）
//   {task:"archive", kinds:["ec","dpf"]} 把專案頻道移到「封存」分類並設為唯讀（不刪除，訊息都保留；機器人仍可發通知）
//   {task:"unarchive", kinds:[...]}         解除唯讀（分類不動，請手動拖回）
// 機器人需要伺服器的「管理頻道」與「管理權限」權限，否則 Discord 回 403。
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
const API = "https://discord.com/api/v10";
const bot = (p: string, init: RequestInit = {}) => fetch(`${API}${p}`, { ...init, headers: { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN") ?? ""}`, "Content-Type": "application/json" } });
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
const DENY = (2048n | 274877906944n | 64n).toString();   // 傳送訊息、在討論串傳訊、新增反應

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const { data: link } = await db.from("arthur_discord").select("guild_id, channels").not("guild_id", "is", null).limit(1).maybeSingle();
  if (!link) return json({ error: "no guild" });
  const g = link.guild_id as string, chans = (link.channels ?? {}) as Record<string, string>;
  const out: Record<string, unknown> = {};
  const all = await (await bot(`/guilds/${g}/channels`)).json();
  const name = (id: string) => (Array.isArray(all) ? all.find((c: any) => c.id === id)?.name : null) ?? id;
  if (body.task === "archive") {
    let cat = Array.isArray(all) ? all.find((c: any) => c.type === 4 && c.name === "封存") : null;
    if (!cat) cat = await (await bot(`/guilds/${g}/channels`, { method: "POST", body: JSON.stringify({ name: "封存", type: 4, position: 99 }) })).json();
    for (const k of body.kinds ?? []) {
      const id = chans[k]; if (!id) { out[k] = "沒有對應頻道"; continue; }
      const mv = await bot(`/channels/${id}`, { method: "PATCH", body: JSON.stringify({ parent_id: cat.id, lock_permissions: false }) });
      const pm = await bot(`/channels/${id}/permissions/${g}`, { method: "PUT", body: JSON.stringify({ type: 0, deny: DENY, allow: "0" }) });
      out[k] = { channel: name(id), moved: mv.status, readonly: pm.status };
    }
  } else if (body.task === "unarchive") {
    for (const k of body.kinds ?? []) {
      const id = chans[k]; if (!id) continue;
      const r = await bot(`/channels/${id}/permissions/${g}`, { method: "DELETE" });
      out[k] = { channel: name(id), status: r.status };
    }
  } else return json({ error: "unknown task" }, 400);
  return json(out);
});
