// 航班速查（115/12/12，旅平險開案用）：航班代號＋日期 → 起飛／降落機場與當地時間（AeroDataBox 免費方案，金鑰放在 AERODATABOX_KEY；資料來源 AeroDataBox）
// 只給東逵和他的助理用；同一個航班一天內查過就用快取，不重複花額度。
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
const OWNER = "0d71bf91-b41e-4410-ad1e-cf973cd15e0a";
const CORS = { "Access-Control-Allow-Origin": "https://eastonesd.github.io", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const cache = new Map<string, { at: number; v: unknown }>();
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: u } = await db.auth.getUser((req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, ""));
  const uid = u?.user?.id; if (!uid) return json({ error: "unauthorized" }, 401);
  if (uid !== OWNER) {
    const { data: s } = await db.from("staff_assistants").select("principal").eq("assistant", uid).maybeSingle();
    if (s?.principal !== OWNER) return json({ error: "forbidden" }, 403);
  }
  const api = Deno.env.get("AERODATABOX_KEY"); if (!api) return json({ error: "no_key" });
  const body = await req.json().catch(() => ({}));
  const no = String(body.flight || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  if (!/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(no)) return json({ error: "bad_flight" }, 400);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || "")) ? String(body.date) : "";
  const ck = no + "|" + date;
  const hit = cache.get(ck); if (hit && Date.now() - hit.at < 864e5) return json(hit.v);
  const url = `https://aerodatabox.p.rapidapi.com/flights/number/${no}${date ? "/" + date : ""}?withAircraftImage=false&withLocation=false`;
  const r = await fetch(url, { headers: { "X-RapidAPI-Key": api, "X-RapidAPI-Host": "aerodatabox.p.rapidapi.com" } });
  if (r.status === 429) return json({ flight: null, error: "quota" });
  const j = await r.json().catch(() => []);
  const f = Array.isArray(j) ? j[0] : null;
  const hm = (x: any) => { const t = x?.scheduledTime?.local || x?.scheduledTimeLocal || ""; const m = String(t).match(/(\d{2}:\d{2})/); return m ? m[1] : ""; };
  const v = f ? { flight: { no, dep_iata: f.departure?.airport?.iata || "", dep_name: f.departure?.airport?.shortName || f.departure?.airport?.name || "", dep_time: hm(f.departure),
    arr_iata: f.arrival?.airport?.iata || "", arr_time: hm(f.arrival), days: "", src: "AeroDataBox" } } : { flight: null };
  cache.set(ck, { at: Date.now(), v });
  return json(v);
});
