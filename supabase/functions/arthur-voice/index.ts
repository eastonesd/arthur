// ============================================================
// 亞瑟的聲音（主人 115/12/08）：把一段文字唸成語音（mp3）。
// 聲音：微軟「雲揚」（主人選定的 1 號・沉穩播報）。只給主人本人用（要帶登入憑證）。
// 微軟語音服務用免費方案（F0，每月 50 萬字；用完只會暫停，不會收費）。
// Secrets：AZURE_SPEECH_KEY、AZURE_SPEECH_REGION（例如 eastasia）
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const VOICE = Deno.env.get("ARTHUR_VOICE") || "zh-CN-YunyangNeural";
const esc = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c]!));
function admin() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
const fail = (msg: string, s: number) => new Response(JSON.stringify({ error: msg }), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response("ok");
  const key = Deno.env.get("AZURE_SPEECH_KEY"), region = Deno.env.get("AZURE_SPEECH_REGION") || "eastasia";
  if (!key) return fail("not configured", 503);
  const auth = req.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return fail("unauthorized", 401);
  const db = admin();
  const { data: u } = await db.auth.getUser(auth.slice(7));
  if (!u?.user) return fail("unauthorized", 401);
  const { data: b } = await db.from("arthur_brain").select("owner").eq("owner", u.user.id).maybeSingle();
  if (!b) return fail("forbidden", 403);
  const body = await req.json().catch(() => ({}));
  const text = String(body.text || "").replace(/\s+/g, " ").trim().slice(0, 600);
  if (!text) return fail("empty", 400);
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN"><voice name="${VOICE}"><prosody rate="-10%" pitch="-8Hz">${esc(text)}</prosody></voice></speak>`;
  const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: { "Ocp-Apim-Subscription-Key": key, "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3", "User-Agent": "arthur" },
    body: ssml,
  });
  if (!r.ok) return fail(`speech ${r.status}`, 502);
  return new Response(r.body, { headers: { ...CORS, "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
});
