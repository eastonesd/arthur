// ============================================================
// 共用行事曆「一句話建立行程」（主人 115/12/08）
// 輸入一句話（例如「週三晚上七點社課咪 北教大」），回傳整理好的行程讓使用者確認後再存。
// 只給行事曆成員用（帶登入憑證）。花費算在亞瑟每月額度裡。
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const MODEL = Deno.env.get("ARTHUR_MODEL") || "claude-sonnet-5-5";
const RATE_IN = Number(Deno.env.get("ARTHUR_RATE_IN") || 2) / 1e6;
const RATE_OUT = Number(Deno.env.get("ARTHUR_RATE_OUT") || 10) / 1e6;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
function admin() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response("ok");
  const auth = req.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);
  const db = admin();
  const { data: u } = await db.auth.getUser(auth.slice(7));
  if (!u?.user) return json({ error: "unauthorized" }, 401);
  const { data: me } = await db.from("cal_members").select("code, name").eq("user_id", u.user.id).maybeSingle();
  if (!me) return json({ error: "forbidden" }, 403);
  const body = await req.json().catch(() => ({}));
  const text = String(body.text || "").trim().slice(0, 300);
  if (!text) return json({ error: "empty" }, 400);
  const now = new Date(Date.now() + 8 * 3600_000);
  const today = now.toISOString().slice(0, 10), wd = "日一二三四五六"[now.getUTCDay()];
  const sys = `你把一句中文行程描述整理成 JSON。今天是 ${today}（星期${wd}），台北時間。說話的人是「${me.name}」（代號 ${me.code}）。
行事曆有兩個人：東逵（代號 dong，習慣用「熊」結尾稱自己的事）與以萍（代號 ping，習慣用「咪」結尾稱她的事）。
只輸出 JSON，不要其他文字：
{"title": 簡短標題（保留原本的叫法，例如「社課咪」）,
 "day": "YYYY-MM-DD"（「週三」指最近一個尚未過去的週三；「下週三」指下一週的週三）,
 "start_time": "HH:MM" 或 null, "end_time": "HH:MM" 或 null,
 "place": 地點或 "", "who": "dong"、"ping" 或 "both"（看標題結尾或語意；不確定就用說話的人）,
 "note": ""}`;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "", "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: MODEL, max_tokens: 250, system: sys, messages: [{ role: "user", content: text }] }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) return json({ error: `model ${r.status}` }, 502);
  const j = await r.json(), us = j.usage ?? {};
  const cost = (us.input_tokens ?? 0) * RATE_IN + (us.output_tokens ?? 0) * RATE_OUT;
  const { data: b } = await db.from("arthur_brain").select("owner, spent_usd").limit(1).maybeSingle();
  if (b) await db.from("arthur_brain").update({ spent_usd: Number(b.spent_usd) + cost }).eq("owner", b.owner);
  const raw = ((j.content ?? []) as { text?: string }[]).map((c) => c.text ?? "").join("");
  try {
    const p = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    const hm = (v: unknown) => (/^\d{1,2}:\d{2}$/.test(String(v)) ? String(v).padStart(5, "0") : null);
    return json({
      title: String(p.title || text).slice(0, 60),
      day: /^\d{4}-\d{2}-\d{2}$/.test(String(p.day)) ? p.day : today,
      start_time: hm(p.start_time), end_time: hm(p.end_time),
      place: String(p.place || "").slice(0, 60),
      who: ["dong", "ping", "both"].includes(p.who) ? p.who : me.code,
      note: String(p.note || "").slice(0, 200),
    });
  } catch { return json({ error: "parse" }, 502); }
});
