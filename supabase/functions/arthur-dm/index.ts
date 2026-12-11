// A.R.T.H.U.R. 私訊主人（Discord）：排程任務或亞瑟需要單獨提醒先生時用
// POST，header x-cron-token，body { title, text, color?, fallback? }
//   預設只私訊；fallback:true 才在私訊不通時退回 A.R.T.H.U.R. 頻道（頻道其他人看得到，私人事務不要用）
//   body { cleanup:"標題" }：刪掉頻道裡亞瑟最近發的、標題相同的訊息（送錯地方時收回用）
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const title = String(body.title ?? "").trim(), text = String(body.text ?? "").trim();
  const { data: hub } = await db.from("arthur_hub").select("owner").limit(1).maybeSingle();
  const { data: link } = await db.from("arthur_discord").select("discord_user_id, channels").eq("owner", hub?.owner).maybeSingle();
  const H = { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN") ?? ""}`, "Content-Type": "application/json" };
  const API = "https://discord.com/api/v10";
  // 診斷：綁定的帳號是誰、跟機器人有沒有在同一個伺服器（只回名稱，不回 ID）
  if (body.diag) {
    const { data: full } = await db.from("arthur_discord").select("guild_id, discord_user_id, allowed_users").eq("owner", hub?.owner).maybeSingle();
    const who = async (uid: string) => {
      const u = await (await fetch(`${API}/users/${uid}`, { headers: H })).json();
      const m = full?.guild_id ? await fetch(`${API}/guilds/${full.guild_id}/members/${uid}`, { headers: H }) : null;
      return { name: u.global_name || u.username, in_guild: m ? m.status : "no guild" };
    };
    const guilds = await (await fetch(`${API}/users/@me/guilds`, { headers: H })).json();
    return json({ owner: full?.discord_user_id ? await who(full.discord_user_id) : null,
      allowed: await Promise.all((full?.allowed_users ?? []).map(who)),
      bot_guilds: Array.isArray(guilds) ? guilds.map((g: { name: string }) => g.name) : guilds,
      saved_guild_matches: Array.isArray(guilds) && guilds.some((g: { id: string }) => g.id === full?.guild_id) });
  }
  // body { guild_icon: url }：換伺服器頭像（115/12/10 主人要求換成東石家辦頭像）；只收自家 GitHub Pages 的圖
  if (body.guild_icon) {
    const url = String(body.guild_icon);
    if (!url.startsWith("https://eastonesd.github.io/")) return json({ error: "url not allowed" }, 400);
    const { data: full } = await db.from("arthur_discord").select("guild_id").eq("owner", hub?.owner).maybeSingle();
    if (!full?.guild_id) return json({ error: "no guild" }, 400);
    const img = await fetch(url);
    if (!img.ok) return json({ error: `image ${img.status}` }, 502);
    const b = new Uint8Array(await img.arrayBuffer());
    let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    const type = url.endsWith(".png") ? "image/png" : "image/jpeg";
    const r = await fetch(`${API}/guilds/${full.guild_id}`, { method: "PATCH", headers: H, body: JSON.stringify({ icon: `data:${type};base64,${btoa(s)}` }) });
    const g = r.ok ? await r.json() : null;
    return json({ ok: r.ok, guild: g?.name, icon: !!g?.icon, error: r.ok ? "" : `${r.status} ${(await r.text()).slice(0, 200)}` }, r.ok ? 200 : 502);
  }
  // body { read_ally: 序號 }：讀亞瑟與該夥伴私訊裡最近的回覆（只回對方的文字與附件網址；115/12/10 看助理挑哪款頭像）
  if (body.read_ally !== undefined) {
    const { data: full } = await db.from("arthur_discord").select("allowed_users").eq("owner", hub?.owner).maybeSingle();
    const uid = (full?.allowed_users ?? [])[Number(body.read_ally)];
    if (!uid) return json({ error: "no such ally" }, 400);
    const d = await fetch(`${API}/users/@me/channels`, { method: "POST", headers: H, body: JSON.stringify({ recipient_id: uid }) });
    if (!d.ok) return json({ error: `open_dm ${d.status}` }, 502);
    const msgs = await (await fetch(`${API}/channels/${(await d.json()).id}/messages?limit=15`, { headers: H })).json();
    return json({ replies: (Array.isArray(msgs) ? msgs : []).filter((m) => m.author?.id === uid).map((m) => ({
      at: m.timestamp, text: m.content, files: (m.attachments ?? []).map((a: { url: string }) => a.url) })) });
  }
  if (body.cleanup && link?.channels?.arthur) {
    const me = await (await fetch(`${API}/users/@me`, { headers: H })).json();
    const msgs = await (await fetch(`${API}/channels/${link.channels.arthur}/messages?limit=20`, { headers: H })).json();
    const del = [];
    for (const m of Array.isArray(msgs) ? msgs : []) {
      if (m.author?.id !== me.id || m.embeds?.[0]?.title !== String(body.cleanup)) continue;
      const r = await fetch(`${API}/channels/${link.channels.arthur}/messages/${m.id}`, { method: "DELETE", headers: H });
      del.push(r.status);
    }
    return json({ ok: true, scanned: Array.isArray(msgs) ? msgs.length : msgs, titles: (Array.isArray(msgs) ? msgs : []).filter((m) => m.author?.id === me.id).slice(0, 5).map((m) => m.embeds?.[0]?.title), deleted: del });
  }
  if (!title && !text) return json({ error: "empty" }, 400);
  // body { ally: 序號 }：改私訊 /allow 加入的夥伴（例如助理 Ping，主人 115/12/05），只限 allowed_users 裡的人
  if (body.ally !== undefined) {
    const { data: full } = await db.from("arthur_discord").select("allowed_users").eq("owner", hub?.owner).maybeSingle();
    const uid = (full?.allowed_users ?? [])[Number(body.ally)];
    if (!uid) return json({ error: "no such ally" }, 400);
    const d = await fetch(`${API}/users/@me/channels`, { method: "POST", headers: H, body: JSON.stringify({ recipient_id: uid }) });
    if (!d.ok) return json({ ok: false, open_dm: `${d.status} ${(await d.text()).slice(0, 200)}` }, 502);
    // body.images: [{ url, title }] 最多 9 張，每張一個附圖卡片（115/12/10：頭像提案給助理挑）
    const imgs = (Array.isArray(body.images) ? body.images : []).slice(0, 9).map((im: { url: string; title?: string }) => ({
      title: String(im.title ?? "").slice(0, 256), color: Number(body.color) || 0xffc400, image: { url: String(im.url) } }));
    const r = await fetch(`${API}/channels/${(await d.json()).id}/messages`, { method: "POST", headers: H, body: JSON.stringify({ embeds: [{
      title: (title || "A.R.T.H.U.R.").slice(0, 256), description: text.slice(0, 4000), color: Number(body.color) || 0xffc400,
      author: { name: "A.R.T.H.U.R.", icon_url: "https://eastonesd.github.io/arthur/assets/projects/arthur.png" },
      footer: { text: "A.R.T.H.U.R." }, timestamp: new Date().toISOString() }, ...imgs] }) });
    return json({ ok: r.ok, via: "ally-dm", error: r.ok ? "" : `${r.status} ${(await r.text()).slice(0, 200)}` }, r.ok ? 200 : 502);
  }
  const targets: { id: string; via: string }[] = [];
  const errors: Record<string, string> = {};
  if (link?.discord_user_id) {
    const r = await fetch(`${API}/users/@me/channels`, { method: "POST", headers: H, body: JSON.stringify({ recipient_id: link.discord_user_id }) });
    if (r.ok) targets.push({ id: (await r.json()).id, via: "dm" });
    else errors.open_dm = `${r.status} ${(await r.text()).slice(0, 200)}`;
  } else errors.open_dm = "沒有綁定 Discord 帳號";
  if (body.fallback === true && link?.channels?.arthur) targets.push({ id: link.channels.arthur, via: "channel" });
  // body.file: { name, b64, type? } → 附檔一起私訊主人（115/12/11：整理好的 Excel 直接傳到 DC）
  const file = body.file && body.file.b64 ? body.file : null;
  for (const t of targets) {
    const payload = { embeds: [{
      title: (title || "A.R.T.H.U.R. 提醒").slice(0, 256), description: text.slice(0, 4000), color: Number(body.color) || 0xffc400,
      author: { name: "A.R.T.H.U.R.", icon_url: "https://eastonesd.github.io/arthur/assets/projects/arthur.png" },
      footer: { text: "A.R.T.H.U.R." }, timestamp: new Date().toISOString() }] };
    let r: Response;
    if (file) {
      const fd = new FormData();
      fd.append("payload_json", JSON.stringify(payload));
      const bin = Uint8Array.from(atob(String(file.b64)), (c) => c.charCodeAt(0));
      fd.append("files[0]", new Blob([bin], { type: String(file.type || "application/octet-stream") }), String(file.name || "file").slice(0, 100));
      r = await fetch(`${API}/channels/${t.id}/messages`, { method: "POST", headers: { Authorization: H.Authorization }, body: fd });
    } else r = await fetch(`${API}/channels/${t.id}/messages`, { method: "POST", headers: H, body: JSON.stringify(payload) });
    if (r.ok) return json({ ok: true, via: t.via, errors });
    errors[t.via] = `${r.status} ${(await r.text()).slice(0, 200)}`;
  }
  return json({ ok: false, errors }, 502);
});
