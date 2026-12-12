// 助理台的繳費證明（收據／繳費截圖）：列出、取得上傳網址、刪除（115/12/12）
// 助理台沒有雙重驗證，所以不直接開放儲存空間；由這支函式確認是東逵或他的助理之後才代辦。
// POST { action: "list" | "sign" | "delete", case_id, name?, ext? }，header Authorization: Bearer <使用者登入權杖>
// 強制險電子保險證（115/12/12，助理台直接上傳）：{ action: "cert_get" | "cert_sign" | "cert_done" | "cert_id" | "cert_del", policy_id, ext? } → cali-certs/<保單所屬業務員 uid>/<保單編號>.<副檔名>，和家辦同一個位置；
//   東逵和思穎的車險都可以（東逵 115/12/12 同意；思穎的放她的資料夾）。cert_id 只回那一張的身分證字號，給保險證查詢網用。
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
const OWNER = "0d71bf91-b41e-4410-ad1e-cf973cd15e0a", TPBU = "74981ebf-fb96-4553-b2fc-b8b20119ae81", BUCKET = "pc-receipts";
const CORS = { "Access-Control-Allow-Origin": "https://eastonesd.github.io", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(token);
  const uid = u?.user?.id;
  if (!uid) return json({ error: "unauthorized" }, 401);
  if (uid !== OWNER) {
    const { data: s } = await db.from("staff_assistants").select("principal").eq("assistant", uid).maybeSingle();
    if (s?.principal !== OWNER) return json({ error: "forbidden" }, 403);
  }
  const body = await req.json().catch(() => ({}));
  if (String(body.action || "").startsWith("cert_")) {
    const pid = Number(body.policy_id);
    if (!Number.isInteger(pid) || pid <= 0) return json({ error: "policy_id" }, 400);
    const { data: p } = await db.from("policies").select("id, owner, data").eq("id", pid).in("owner", [OWNER, TPBU]).maybeSingle();
    if (!p) return json({ error: "not found" }, 404);
    if (body.action === "cert_id") return json({ id: String(p.data?.insured_id_number || "").toUpperCase(), plate: p.data?.plate_number || "" });
    const cs = db.storage.from("cali-certs"), dir = String(p.owner);
    const { data: ls } = await cs.list(dir, { search: `${pid}.` });
    const mine = (ls || []).filter((f) => f.name.startsWith(`${pid}.`));
    if (body.action === "cert_get") {
      if (!mine.length) return json({ file: null });
      const { data } = await cs.createSignedUrl(`${dir}/${mine[0].name}`, 600);
      return json({ file: { name: mine[0].name, url: data?.signedUrl || "" } });
    }
    if (body.action === "cert_sign") {
      const ext = String(body.ext || "").toLowerCase().replace(/[^a-z]/g, "");
      if (!["jpg", "jpeg", "png", "heic", "webp", "pdf"].includes(ext)) return json({ error: "ext" }, 400);
      const { data, error } = await cs.createSignedUploadUrl(`${dir}/${pid}.${ext}`, { upsert: true });
      if (error) return json({ error: error.message }, 500);
      return json({ path: data.path, token: data.token });
    }
    if (body.action === "cert_del") {   // 傳錯了：刪掉這張保單的保險證（115/12/13 主人要求）
      if (mine.length) await cs.remove(mine.map((f) => `${dir}/${f.name}`));
      return json({ ok: true, removed: mine.length });
    }
    if (body.action === "cert_done") {   // 上傳成功後：同一張保單只留最新這個檔
      const keep = `${pid}.${String(body.ext || "").toLowerCase().replace(/[^a-z]/g, "")}`;
      const rm = mine.filter((f) => f.name !== keep).map((f) => `${dir}/${f.name}`);
      if (rm.length) await cs.remove(rm);
      return json({ ok: true });
    }
    return json({ error: "action" }, 400);
  }
  const id = Number(body.case_id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: "case_id" }, 400);
  const { data: c } = await db.from("pc_cases").select("id, data").eq("id", id).eq("owner", OWNER).maybeSingle();
  if (!c) return json({ error: "not found" }, 404);
  const dir = `${OWNER}/${id}`, st = db.storage.from(BUCKET);
  const safe = (n: unknown) => String(n || "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 80);
  if (body.action === "list") {
    const { data } = await st.list(dir, { sortBy: { column: "name", order: "asc" } });
    const files = (data || []).filter((f) => f.name && !f.name.startsWith("."));
    const urls = await Promise.all(files.map((f) => st.createSignedUrl(`${dir}/${f.name}`, 600).then((x) => x.data?.signedUrl || "")));
    if ((c.data?.receipts || 0) !== files.length) await db.from("pc_cases").update({ data: { ...c.data, receipts: files.length } }).eq("id", id);
    return json({ files: files.map((f, i) => ({ name: f.name, url: urls[i] })) });
  }
  if (body.action === "sign") {
    const ext = safe(body.ext).replace(/\./g, "").toLowerCase() || "jpg";
    const name = `${new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14)}-${crypto.randomUUID().slice(0, 6)}.${ext}`;
    const { data, error } = await st.createSignedUploadUrl(`${dir}/${name}`);
    if (error) return json({ error: error.message }, 500);
    return json({ path: data.path, token: data.token, name });
  }
  if (body.action === "delete") {
    const name = safe(body.name); if (!name) return json({ error: "name" }, 400);
    const { error } = await st.remove([`${dir}/${name}`]);
    return json({ ok: !error });
  }
  return json({ error: "action" }, 400);
});
