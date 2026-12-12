// 航班速查（115/12/12，旅平險開案用）：輸入航班代號 → 起飛／降落機場與時間（AirLabs 免費額度，金鑰放在 AIRLABS_KEY）
// 只給東逵和他的助理用；同一個航班一天內查過就用快取，不重複花額度。
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
const OWNER = "0d71bf91-b41e-4410-ad1e-cf973cd15e0a";
const CORS = { "Access-Control-Allow-Origin": "https://eastonesd.github.io", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const cache = new Map<string, { at: number; v: unknown }>();
const DAYS: Record<string, string> = { mon: "一", tue: "二", wed: "三", thu: "四", fri: "五", sat: "六", sun: "日" };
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
  const api = Deno.env.get("AIRLABS_KEY"); if (!api) return json({ error: "no_key" });
  const body = await req.json().catch(() => ({}));
  const no = String(body.flight || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  if (!/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(no)) return json({ error: "bad_flight" }, 400);
  const hit = cache.get(no); if (hit && Date.now() - hit.at < 864e5) return json(hit.v);
  const r = await fetch(`https://airlabs.co/api/v9/routes?flight_iata=${no}&api_key=${api}`);
  const j = await r.json().catch(() => ({}));
  const f = (j.response || [])[0];
  const v = f ? { flight: { no, dep_iata: f.dep_iata, dep_time: f.dep_time, arr_iata: f.arr_iata, arr_time: f.arr_time, duration: f.duration,
    days: Array.isArray(f.days) ? "週" + f.days.map((d: string) => DAYS[d] || d).join("、") : "" } } : { flight: null, error: j.error?.message };
  cache.set(no, { at: Date.now(), v });
  return json(v);
});
