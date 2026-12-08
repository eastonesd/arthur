// 日日桌面小工具的資料（115/12/08）：GET ?k=<小工具鑰匙> → 這週（週日起）與下週的行程（只讀）
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const H = { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };
Deno.serve(async (req) => {
  const k = new URL(req.url).searchParams.get("k") ?? "";
  if (!/^[0-9a-f]{48}$/.test(k)) return new Response(JSON.stringify({ error: "bad key" }), { status: 401, headers: H });
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: w } = await db.from("cal_widget_keys").select("user_id").eq("key", k).maybeSingle();
  if (!w) return new Response(JSON.stringify({ error: "bad key" }), { status: 401, headers: H });
  const { data: m } = await db.from("cal_members").select("code, name").eq("user_id", w.user_id).maybeSingle();
  if (!m) return new Response(JSON.stringify({ error: "not member" }), { status: 403, headers: H });
  // 這一週（週日為第一天）＋下週，小工具自己挑要顯示哪幾天
  const t = new Date(Date.now() + 8 * 3600_000), today = t.toISOString().slice(0, 10);
  const sun = new Date(t.getTime() - t.getUTCDay() * 86400_000), d0 = sun.toISOString().slice(0, 10), d2 = new Date(sun.getTime() + 13 * 86400_000).toISOString().slice(0, 10);
  const { data: ev } = await db.from("cal_events").select("who, title, day, end_day, start_time, end_time, place, needs_ride, all_day").eq("calendar", "home").lte("day", d2).or(`day.gte.${d0},end_day.gte.${d0}`).order("day").order("start_time", { nullsFirst: true });
  const events = (ev ?? []).map((e) => ({ day: e.day, endDay: e.end_day ?? "", time: e.start_time ? String(e.start_time).slice(0, 5) : "", end: e.end_time ? String(e.end_time).slice(0, 5) : "", title: e.title, who: e.who, place: e.place ?? "", ride: !!e.needs_ride }));
  return new Response(JSON.stringify({ me: m.code, name: m.name, today, week: d0, now: t.toISOString().slice(11, 16), events }), { headers: H });
});
