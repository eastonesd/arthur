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
  let sun = new Date(t.getTime() - t.getUTCDay() * 86400_000), d0 = sun.toISOString().slice(0, 10), d2 = new Date(sun.getTime() + 13 * 86400_000).toISOString().slice(0, 10);
  // ?range=month：大尺寸小工具要整個月（含前後補滿的週），從這個月 1 號那週的週日起 42 天（主人 115/12/10）
  const month = new URL(req.url).searchParams.get("range") === "month";
  if (month) { const f = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1)); sun = new Date(f.getTime() - f.getUTCDay() * 86400_000);
    d0 = sun.toISOString().slice(0, 10); d2 = new Date(sun.getTime() + 41 * 86400_000).toISOString().slice(0, 10); }
  const { data: ev } = await db.from("cal_events").select("who, title, day, end_day, start_time, end_time, place, needs_ride, all_day").eq("calendar", "home").lte("day", d2).or(`day.gte.${d0},end_day.gte.${d0}`).order("day").order("start_time", { nullsFirst: true });
  const events = (ev ?? []).map((e) => ({ day: e.day, endDay: e.end_day ?? "", time: e.start_time ? String(e.start_time).slice(0, 5) : "", end: e.end_time ? String(e.end_time).slice(0, 5) : "", title: e.title, who: e.who, place: e.place ?? "", ride: !!e.needs_ride }));
  // 亞瑟靈動島（Rainmeter，主人 115/12/09）：?fmt=island → §主標§副標§狀態§今天剩下的§
  if (new URL(req.url).searchParams.get("fmt") === "island") {
    const nowM = t.getUTCHours() * 60 + t.getUTCMinutes(), tomorrow = new Date(t.getTime() + 86400_000).toISOString().slice(0, 10);
    const toM = (s: string) => (s ? +s.slice(0, 2) * 60 + +s.slice(3, 5) : -1), hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    type It = { day: string; m: number; text: string; ride: boolean };
    const items: It[] = [];
    for (const e of events) {
      if (e.day !== today && e.day !== tomorrow) continue;
      const st = toM(e.time), en = toM(e.end);
      if (m.code === "ping") { if (e.who !== "dong" && st >= 0) items.push({ day: e.day, m: st, text: e.title, ride: false }); continue; }
      if (e.who !== "ping" && st >= 0) items.push({ day: e.day, m: st, text: e.title + (e.place ? `・${e.place}` : ""), ride: false });
      if (e.who === "ping" && e.ride) {
        if (st >= 0) items.push({ day: e.day, m: st - 30, text: `出門送以萍・${e.title}`, ride: true });
        if (en >= 0) items.push({ day: e.day, m: en, text: `接以萍・${e.title}結束`, ride: true });
      }
    }
    items.sort((a, b) => a.day.localeCompare(b.day) || a.m - b.m);
    const left = items.filter((x) => x.day === today && x.m >= nowM - 5);
    const next = left[0] ?? items.find((x) => x.day === tomorrow);
    let main = "今天沒有行程了", sub = "", state = "idle";
    if (next) {
      const d = next.day === today ? next.m - nowM : 0;
      main = `${hhmm(Math.max(0, next.m))}  ${next.text}`;
      sub = next.day !== today ? "明天" : d <= 0 ? "現在" : d < 60 ? `還有 ${d} 分` : `還有 ${Math.floor(d / 60)} 小時${d % 60 ? ` ${d % 60} 分` : ""}`;
      state = next.day === today && d <= 30 ? (next.ride ? "ride" : "soon") : "normal";
    }
    const rest = left.slice(next && next.day === today ? 1 : 0, 6).map((x) => `${hhmm(Math.max(0, x.m))}  ${x.text}`).join("\n") || "今天接下來沒有其他行程";
    return new Response(`§${main}§${sub}§${state}§${rest}§`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  // 電腦版小工具（Rainmeter）：?fmt=rm 回純文字，每個區塊用 § 分開（主人 115/12/09）
  if (new URL(req.url).searchParams.get("fmt") === "rm") {
    const WD = "日一二三四五六", mark = (w: string) => (w === "dong" ? "◆" : w === "ping" ? "●" : "★");
    const days = Array.from({ length: 7 }, (_, i) => new Date(sun.getTime() + i * 86400_000).toISOString().slice(0, 10));
    const cols = days.map((d) => {
      const list = events.filter((e) => e.day === d || (e.endDay && e.day < d && e.endDay >= d))
        .sort((a, b) => (a.time ? 1 : 0) - (b.time ? 1 : 0) || a.time.localeCompare(b.time));
      const lines = list.slice(0, 6).map((e) => `${mark(e.who)}${e.time ? e.time + " " : ""}${e.title}`);
      if (list.length > 6) lines.push(`  …還有 ${list.length - 6} 筆`);
      return `${WD[new Date(d + "T00:00:00Z").getUTCDay()]} ${+d.slice(5, 7)}/${+d.slice(8, 10)}¦${lines.join("\n") || " "}`;
    });
    let wx = "";
    try {
      const r = await fetch("https://api.open-meteo.com/v1/forecast?latitude=25.05&longitude=121.53&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FTaipei&forecast_days=1");
      const j = await r.json(), c = j.current?.weather_code ?? -1;
      const txt = c === 0 ? "晴" : c <= 2 ? "晴時多雲" : c === 3 ? "陰" : c <= 48 ? "霧" : c <= 67 ? "雨" : c <= 77 ? "雪" : c <= 82 ? "陣雨" : c <= 99 ? "雷雨" : "";
      wx = `${Math.round(j.current.temperature_2m)}°  ${txt}  ${Math.round(j.daily.temperature_2m_min[0])}–${Math.round(j.daily.temperature_2m_max[0])}°  降雨 ${j.daily.precipitation_probability_max[0] ?? 0}%`;
    } catch { wx = ""; }
    const roc = `${+today.slice(0, 4) - 1911} 年 ${+today.slice(5, 7)} 月 ${+today.slice(8, 10)} 日・週${WD[t.getUTCDay()]}`;
    const body = `§${roc}¦${t.getUTCDay()}¦${wx || "台北"}§` + cols.join("§") + "§";
    return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  return new Response(JSON.stringify({ me: m.code, name: m.name, today, week: month ? new Date(t.getTime() - t.getUTCDay() * 86400_000).toISOString().slice(0, 10) : d0, grid: d0, now: t.toISOString().slice(11, 16), events }), { headers: H });
});
