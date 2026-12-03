// ============================================================
// discord-purge：清除公開頻道裡含客戶個資的舊訊息（主人 115/12/03）
// 一次性工具。呼叫須帶 x-cron-token。
//   { mode:"scan" }                 → 列出伺服器各文字頻道最近的訊息（作者、標題摘要），不刪任何東西
//   { mode:"delete", items:[{c,m}] } → 刪除指定訊息（c=頻道 ID，m=訊息 ID）
// 用完即停用。
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const API = "https://discord.com/api/v10";
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
const bot = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN") ?? ""}`, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// deno-lint-ignore no-explicit-any
async function call(path: string, init: RequestInit = {}): Promise<any> {
  for (let i = 0; i < 5; i++) {
    const r = await bot(path, init);
    if (r.status === 429) { const j = await r.json().catch(() => ({})); await sleep(((j.retry_after ?? 1) * 1000) + 100); continue; }
    if (r.status === 204) return { ok: true };
    const j = await r.json().catch(() => null);
    return r.ok ? j : { error: r.status, body: j };
  }
  return { error: 429 };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));

  if (body.mode === "delete") {
    const res: unknown[] = [];
    for (const it of (body.items ?? []) as { c: string; m: string }[]) {
      if (!/^\d+$/.test(it.c) || !/^\d+$/.test(it.m)) continue;
      const r = await call(`/channels/${it.c}/messages/${it.m}`, { method: "DELETE" });
      res.push({ ...it, ok: !!r?.ok, err: r?.error });
    }
    return json({ deleted: res });
  }

  // scan
  const { data: hub } = await db.from("arthur_hub").select("owner").limit(1).maybeSingle();
  const { data: link } = await db.from("arthur_discord").select("guild_id,channels").eq("owner", hub?.owner).maybeSingle();
  const guild = body.guild ?? link?.guild_id;
  // deno-lint-ignore no-explicit-any
  const chans: any[] = guild ? await call(`/guilds/${guild}/channels`) : [];
  const text = Array.isArray(chans) ? chans.filter((c) => c.type === 0 || c.type === 5) : [];
  const out: unknown[] = [];
  const limit = Math.min(Number(body.per ?? 500), 2000);
  for (const c of text) {
    let before = "";
    let n = 0;
    while (n < limit) {
      // deno-lint-ignore no-explicit-any
      const msgs: any = await call(`/channels/${c.id}/messages?limit=100${before ? `&before=${before}` : ""}`);
      if (!Array.isArray(msgs) || !msgs.length) { if (!Array.isArray(msgs)) out.push({ c: c.id, name: c.name, err: msgs?.error }); break; }
      for (const m of msgs) {
        const e = m.embeds?.[0];
        out.push({
          c: c.id, ch: c.name, m: m.id, t: m.timestamp?.slice(0, 16), a: m.author?.username, bot: !!m.author?.bot,
          ti: (e?.title ?? "").slice(0, 80), au: e?.author?.name ?? "", tx: ((e?.description ?? "") + " " + (m.content ?? "")).replace(/\s+/g, " ").slice(0, 160),
          f: (m.attachments ?? []).length,
        });
      }
      n += msgs.length;
      before = msgs[msgs.length - 1].id;
      if (msgs.length < 100) break;
    }
  }
  return json({ guild, channels: text.map((c) => ({ id: c.id, name: c.name })), count: out.length, msgs: out });
});
