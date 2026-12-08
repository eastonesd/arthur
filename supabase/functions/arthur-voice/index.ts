// ============================================================
// 亞瑟的聲音（主人 115/12/08）：把一段文字唸成語音（mp3）。只給主人本人用（要帶登入憑證）。
// 語音服務：Google Cloud Text-to-Speech（主人 115/12/08 改用；微軟註冊失敗）。
// Google 用超過免費額度會收費，所以這裡自己設上限：每月最多 VOICE_CAP 字（預設 30 萬，遠低於免費額度 100 萬）。
// Secrets：GOOGLE_TTS_KEY（只開放 Text-to-Speech 的金鑰）
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const CAP = Number(Deno.env.get("VOICE_CAP") || 300000);
const RATE = Number(Deno.env.get("VOICE_RATE") || 1.2); // 主人要的語速（1 = 正常；115/12/08 調到 1.2）
// 可選的男聲（試聽清單）
const VOICES: Record<string, { lang: string; name: string; label: string; tune: boolean }> = {
  "tw-b": { lang: "cmn-TW", name: "cmn-TW-Wavenet-B", label: "台灣・沉穩男聲 B（主人選定，語速調快）", tune: true },
  "tw-c": { lang: "cmn-TW", name: "cmn-TW-Wavenet-C", label: "台灣・男聲 C", tune: true },
  "charon": { lang: "cmn-CN", name: "cmn-CN-Chirp3-HD-Charon", label: "擬真・Charon", tune: false },
  "orus": { lang: "cmn-CN", name: "cmn-CN-Chirp3-HD-Orus", label: "擬真・Orus", tune: false },
  "iapetus": { lang: "cmn-CN", name: "cmn-CN-Chirp3-HD-Iapetus", label: "擬真・Iapetus", tune: false },
  "fenrir": { lang: "cmn-CN", name: "cmn-CN-Chirp3-HD-Fenrir", label: "擬真・Fenrir", tune: false },
};
function admin() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response("ok");
  // 排程金鑰的自我檢查：產生每個聲音的試聽（base64），給 Claude 驗證與做試聽檔
  const tok = req.headers.get("x-cron-token");
  if (tok !== null) {
    const db0 = admin();
    const { data: ok } = await db0.rpc("check_reminder_token", { t: tok });
    if (!ok) return out({ error: "unauthorized" }, 401);
    const key0 = Deno.env.get("GOOGLE_TTS_KEY");
    if (!key0) return out({ ready: false });
    const text0 = "晚安，葉里克先生，請問有什麼事情吩咐？";
    const res: Record<string, string> = {};
    for (const [id, v] of Object.entries(VOICES)) {
      const r0 = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key0)}`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: { text: text0 }, voice: { languageCode: v.lang, name: v.name }, audioConfig: v.tune ? { audioEncoding: "MP3", speakingRate: RATE, pitch: -2 } : { audioEncoding: "MP3" } }) });
      res[id] = r0.ok ? (await r0.json()).audioContent : `error ${r0.status} ${(await r0.text()).slice(0, 160)}`;
    }
    return out({ ready: true, samples: res });
  }
  const auth = req.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return out({ error: "unauthorized" }, 401);
  const db = admin();
  const { data: u } = await db.auth.getUser(auth.slice(7));
  if (!u?.user) return out({ error: "unauthorized" }, 401);
  const { data: b } = await db.from("arthur_brain").select("owner, voice_month, voice_chars, voice_name").eq("owner", u.user.id).maybeSingle();
  if (!b) return out({ error: "forbidden" }, 403);
  const body = await req.json().catch(() => ({}));
  const key = Deno.env.get("GOOGLE_TTS_KEY");

  if (body.task === "info") return out({ ready: !!key, voice: b.voice_name || "tw-b", voices: Object.entries(VOICES).map(([id, v]) => ({ id, label: v.label })), used: b.voice_chars, cap: CAP });
  if (body.task === "choose") {
    if (!VOICES[body.voice]) return out({ error: "bad voice" }, 400);
    await db.from("arthur_brain").update({ voice_name: body.voice }).eq("owner", b.owner);
    return out({ ok: true });
  }
  if (!key) return out({ error: "not configured" }, 503);
  const text = String(body.text || "").replace(/\s+/g, " ").trim().slice(0, 600);
  if (!text) return out({ error: "empty" }, 400);
  const month = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 7);
  const used = b.voice_month === month ? Number(b.voice_chars || 0) : 0;
  if (used + text.length > CAP) return out({ error: "monthly cap" }, 429);
  const v = VOICES[body.voice] || VOICES[b.voice_name || "tw-b"] || VOICES["tw-b"];
  const r = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ input: { text }, voice: { languageCode: v.lang, name: v.name }, audioConfig: v.tune ? { audioEncoding: "MP3", speakingRate: RATE, pitch: -2 } : { audioEncoding: "MP3" } }),
  });
  if (!r.ok) { console.error("tts", r.status, (await r.text()).slice(0, 300)); return out({ error: `speech ${r.status}` }, 502); }
  const j = await r.json();
  await db.from("arthur_brain").update({ voice_month: month, voice_chars: used + text.length }).eq("owner", b.owner);
  const bytes = Uint8Array.from(atob(j.audioContent), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: { ...CORS, "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
});
