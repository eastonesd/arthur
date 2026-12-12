// dongkui.c 脆貼文追蹤：每 15 分鐘看一次 eastone.ecommerce 的發文紀錄（content/dongkui/posted.json）
// 1) 新發出的貼文 → 馬上私訊主人連結
// 2) 隔天 08:00（台灣）→ 再私訊一次，提醒分享到 IG（主人 115/12/05：脆發文、隔天早上 IG 分享）
// 3) 發文前一晚（週六、週二 20:00 後，台灣）→ 提醒明天 20:00 要發的那篇；佇列裡沒有就提醒「還沒排稿」（主人 115/12/12）
// 狀態存在 arthur_settings.dongkui_watch：{ seen: [id], remind: [{ id, url, title, at }], eve: 'YYYY-MM-DD' }
// POST，header x-cron-token
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
const MAIN = "0d71bf91-b41e-4410-ad1e-cf973cd15e0a";
const RAW = "https://raw.githubusercontent.com/eastonesd/ec/main/content/dongkui/";
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
async function dm(db: any, text: string): Promise<boolean> {
  const bot = Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
  const { data: d } = await db.from("arthur_discord").select("discord_user_id").eq("owner", MAIN).maybeSingle();
  if (!bot || !d?.discord_user_id) return false;
  const H = { Authorization: `Bot ${bot}`, "Content-Type": "application/json" };
  const ch = await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: H, body: JSON.stringify({ recipient_id: d.discord_user_id }) });
  if (!ch.ok) return false;
  const r = await fetch(`https://discord.com/api/v10/channels/${(await ch.json()).id}/messages`, { method: "POST", headers: H, body: JSON.stringify({ content: text.slice(0, 1900) }) });
  return r.ok;
}
// 下一個台灣時間 08:00（發文當天之後的那一個）
function next8(iso: string): string {
  const t = new Date(Date.parse(iso) + 8 * 3600e3);           // 台灣時間的「表面時間」
  const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1, 0, 0)); // 隔天 08:00 台灣 = 00:00 UTC
  return d.toISOString();
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);

  const bust = `?t=${Date.now()}`;
  const [pr, qr] = await Promise.all([fetch(RAW + "posted.json" + bust), fetch(RAW + "queue.json" + bust)]);
  if (!pr.ok || !qr.ok) return json({ error: "github fetch failed", posted: pr.status, queue: qr.status }, 502);
  const posted = await pr.json() as Record<string, { id: string; at: string; url?: string }>;
  const queue = await qr.json() as { id: string; text: string }[];
  const title = (id: string) => (queue.find((q) => q.id === id)?.text ?? "").split("\n")[0];

  const { data: row } = await db.from("arthur_settings").select("value").eq("key", "dongkui_watch").maybeSingle();
  const st = row?.value ? JSON.parse(row.value) : { seen: [], remind: [] };
  const out: string[] = [];

  for (const [id, p] of Object.entries(posted)) {
    if (id.startsWith("_") || st.seen.includes(id)) continue;
    const t = title(id);
    if (await dm(db, `先生，脆貼文已發出 ✅\n${t}\n${p.url ?? ""}\n\n明天早上 8 點我會再提醒您分享到 IG。`)) {
      st.seen.push(id);
      st.remind.push({ id, url: p.url ?? "", title: t, at: next8(p.at) });
      out.push("posted:" + id);
    }
  }
  const now = Date.now();
  const keep = [];
  for (const r of st.remind) {
    if (Date.parse(r.at) <= now) {
      if (await dm(db, `早安，先生 ☀️ 該把昨天的脆文分享到 IG 了：\n${r.title}\n${r.url}\n\n（IG 手機 App → 新增限動 → 貼上連結，或在脆的貼文按「分享 → Instagram」）`)) { out.push("remind:" + r.id); continue; }
    }
    keep.push(r);
  }
  st.remind = keep;

  // 前一晚提醒：明天是週日或週三（固定 20:00 發文日）
  const tw = new Date(now + 8 * 3600e3), dow = tw.getUTCDay(), hr = tw.getUTCHours();
  if ((dow === 6 || dow === 2) && hr >= 20) {
    const tm = new Date(Date.UTC(tw.getUTCFullYear(), tw.getUTCMonth(), tw.getUTCDate() + 1));
    const day = tm.toISOString().slice(0, 10);
    if (st.eve !== day) {
      const roc = `${tm.getUTCFullYear() - 1911}/${String(tm.getUTCMonth() + 1).padStart(2, "0")}/${String(tm.getUTCDate()).padStart(2, "0")}`;
      const next = queue.find((q) => (q as { at?: string }).at?.startsWith(day) && !posted[q.id]);
      const msg = next
        ? `先生，明天（${roc}）20:00 dongkui.c 會自動發這篇：\n${next.text.split("\n")[0]}\n\n要改的話今晚跟我說。`
        : `先生，明天（${roc}）20:00 是 dongkui.c 的發文日，但還沒排稿 ⚠️\n要寫哪一篇，今晚跟我說一聲，我來寫草稿給您看。`;
      if (await dm(db, msg)) { st.eve = day; out.push("eve:" + day); }
    }
  }
  await db.from("arthur_settings").upsert({ key: "dongkui_watch", value: JSON.stringify(st) });
  return json({ ok: true, did: out });
});
