// ============================================================
// 東石交易大腦 → 雲端鏡像（主人 115/12/06：想在 iPhone 上看交易大腦）
// 電腦上的 eastone.trader 把模擬交易事件 POST 上來（header x-ingest-token），存進 trader_events；
// 手機登入 A.R.T.H.U.R. 後在 trader/ 頁唯讀觀看。只收事件紀錄，不接受也不轉送任何下單指令。
// 金鑰明文只在電腦的 .env（TRADER_SYNC_TOKEN），資料庫只存 SHA-256（trader_ingest）。
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const json = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}

async function sha256(t: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const token = req.headers.get("x-ingest-token") ?? "";
  if (!token) return json({ error: "unauthorized" }, 401);
  const db = adminClient();
  const { data: who } = await db.from("trader_ingest").select("owner").eq("token_hash", await sha256(token)).maybeSingle();
  if (!who) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null) as { run?: string; events?: Record<string, unknown>[]; swing?: Record<string, unknown> } | null;
  // 突破月線（波段模擬帳本）：每晚收盤後上傳整本帳＋最近事件（主人 115/12/10：交易要能在手機看）
  if (body?.swing) {
    const sw = body.swing as { strategy?: string; name?: string; day?: string; book?: Record<string, unknown>; events?: Record<string, unknown>[] };
    const sid = String(sw.strategy ?? "");
    if (!/^[A-Z0-9-]{3,30}$/.test(sid) || typeof sw.book !== "object") return json({ error: "bad request" }, 400);
    const evs = (Array.isArray(sw.events) ? sw.events : []).slice(-200);
    if (evs.some((e) => e?.mode === "live")) return json({ error: "live mode is not accepted" }, 400);
    const { error } = await db.from("trader_swing").upsert({ owner: who.owner, strategy: sid, name: String(sw.name ?? sid).slice(0, 60),
      day: /^\d{4}-\d{2}-\d{2}$/.test(String(sw.day)) ? sw.day : null, book: sw.book, events: evs, updated_at: new Date().toISOString() });
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, stored: 1 });
  }
  const run = String(body?.run ?? "");
  const events = Array.isArray(body?.events) ? body!.events.slice(0, 1000) : [];
  if (!/^\d{4}-\d{2}-\d{2}[\w.-]*$/.test(run) || !events.length) return json({ error: "bad request" }, 400);
  if (events.some((e) => e?.mode === "live")) return json({ error: "live mode is not accepted" }, 400);
  const rows = events.filter((e) => Number.isInteger(e?.seq) && typeof e?.ts === "string").map((e) => ({
    owner: who.owner, run, day: run.slice(0, 10), seq: e.seq as number, ts: e.ts as string, ev: e,
  }));
  const { error } = await db.from("trader_events").upsert(rows, { onConflict: "owner,run,seq", ignoreDuplicates: true });
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true, stored: rows.length });
});
