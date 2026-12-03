// 帶貨片發布時段：Supabase 排程（準時）在有「已核准、時間已到」的帶貨片時，
// 在 eastone.ecommerce 寫入 promo/.tick，觸發「帶貨片發布」流程（GitHub 自己的定時器常延誤或跳過）。
// 發文本身由東石電商做：它會再檢查核准紀錄、時間與是否發過。需要 x-cron-token。
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
const b64 = (s: string) => { let bin = ""; for (const x of new TextEncoder().encode(s)) bin += String.fromCharCode(x); return btoa(bin); };
Deno.serve(async (req) => {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return new Response("unauthorized", { status: 401 });
  const { data: due } = await db.from("arthur_promo").select("id, slug").eq("status", "approved").lte("post_at", new Date().toISOString()).order("post_at").limit(1);
  if (!due?.length) return Response.json({ idle: true });
  const tok = Deno.env.get("ARTHUR_GITHUB_TOKEN") ?? "";
  const H = { Authorization: `Bearer ${tok}`, Accept: "application/vnd.github+json", "User-Agent": "arthur", "Content-Type": "application/json" };
  const url = "https://api.github.com/repos/eastonesd/eastone.ecommerce/contents/promo/.tick";
  const cur = await fetch(url, { headers: H });
  const sha = cur.ok ? (await cur.json()).sha : undefined;
  const r = await fetch(url, { method: "PUT", headers: H, body: JSON.stringify({
    message: `帶貨片發布時段：${due[0].slug}`, content: b64(`${new Date().toISOString()} ${due[0].slug}\n`), ...(sha ? { sha } : {}),
    committer: { name: "A.R.T.H.U.R.", email: "arthur@users.noreply.github.com" } }) });
  if (!r.ok) return Response.json({ error: `寫入 promo/.tick 失敗（GitHub ${r.status}）` }, { status: 500 });
  await db.from("arthur_promo").update({ status: "posted", updated_at: new Date().toISOString() }).eq("id", due[0].id);
  return Response.json({ triggered: due[0].slug });
});
