// ============================================================
// booking-dm：東石預約諮詢的「副本私訊」
// 主人的通知由 arthur-discord {task:"booking-new"} 發；這裡把同一張預約卡（含確認／婉拒按鈕）
// 私訊給 arthur_settings.booking_dm 列的人（Discord 使用者 ID，逗號分隔）。
//   115/12/03：加入助理（以萍）；思穎、柏穎目前用 LINE，之後再說
// 按鈕的處理仍在 arthur-discord（同一個機器人），誰先按都算，另一邊再按會顯示「已處理過」。
// 私訊不通就略過，不退回頻道（避免客戶資料出現在公開頻道）。
// 呼叫：資料庫 booking_submit 帶 x-cron-token，body { id }
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const API = "https://discord.com/api/v10";
const GOLD = 0xf5b43a;
const AV = "https://eastonesd.github.io/arthur/assets/projects/arthur.png";
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
const bot = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN") ?? ""}`, "Content-Type": "application/json" } });

const WD = "日一二三四五六";
const tp = (iso: string) => new Date(Date.parse(iso) + 8 * 3600_000);
const sDate = (iso: string) => tp(iso).toISOString().slice(0, 10);
const sTime = (iso: string) => tp(iso).toISOString().slice(11, 16);
const nice = (iso: string) => { const d = sDate(iso); return `${+d.slice(5, 7)}/${+d.slice(8, 10)}（週${WD[new Date(d + "T00:00:00Z").getUTCDay()]}）${sTime(iso)}`; };
const phoneText = (p: string) => p.replace(/^(\d{4})(\d{3})(\d{3})$/, "$1-$2-$3");

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const { id } = await req.json().catch(() => ({}));

  const { data: st } = await db.from("arthur_settings").select("value").eq("key", "booking_dm").maybeSingle();
  const { data: hub } = await db.from("arthur_hub").select("owner").limit(1).maybeSingle();
  const { data: link } = await db.from("arthur_discord").select("discord_user_id").eq("owner", hub?.owner).maybeSingle();
  const ids = String(st?.value ?? "").split(/[,\s]+/).filter((x) => /^\d{15,22}$/.test(x) && x !== link?.discord_user_id);
  if (!ids.length) return json({ skip: "沒有副本收件人" });

  const { data: b } = await db.from("bookings").select("*").eq("id", String(id ?? "")).maybeSingle();
  if (!b) return json({ error: "找不到預約" }, 404);
  const sid = [b.slot_id, b.slot2_id].filter(Boolean);
  const { data: slots } = sid.length ? await db.from("booking_slots").select("id, start_at").in("id", sid) : { data: [] };
  const S = new Map((slots ?? []).map((s: { id: string; start_at: string }) => [s.id, s.start_at]));
  const s1 = S.get(b.slot_id), s2 = S.get(b.slot2_id);

  const text = [
    `**${b.name}**　${phoneText(b.phone)}${b.line_name ? `　LINE：${b.line_name}` : ""}`,
    `想了解：${(b.topics ?? []).join("、") || "—"}`,
    `家庭：${b.family || "—"}　保單：${b.policy_count || "—"}`,
    `會面：${b.mode}${b.area ? `（${b.area}）` : ""}`,
    `首選：${s1 ? nice(s1) : "—"}${s2 ? `\n備選：${nice(s2)}` : ""}${b.other_time ? `\n其他時間：${b.other_time}` : ""}`,
    b.note ? `備註：${b.note}` : "",
    "", "請確認時段。客戶看到的說明是：加 LINE 傳「預約」，我們一個工作天內回覆確認。",
  ].filter((x) => x !== "").join("\n").replace("\n請確認", "\n\n請確認");
  const btns = [
    ...(s1 ? [{ type: 2, style: 3, label: `確認首選 ${sDate(s1).slice(5).replace("-", "/")} ${sTime(s1)}`, custom_id: `bk-ok:${b.id}:1` }] : []),
    ...(s2 ? [{ type: 2, style: 1, label: `改約備選 ${sDate(s2).slice(5).replace("-", "/")} ${sTime(s2)}`, custom_id: `bk-ok:${b.id}:2` }] : []),
    { type: 2, style: 4, label: "婉拒", custom_id: `bk-no:${b.id}` },
  ];
  const out = [];
  for (const uid of ids) {
    const ch = await bot("/users/@me/channels", { method: "POST", body: JSON.stringify({ recipient_id: uid }) });
    if (!ch.ok) { out.push({ ok: false, step: "dm", status: ch.status }); continue; }
    const r = await bot(`/channels/${(await ch.json()).id}/messages`, { method: "POST", body: JSON.stringify({
      embeds: [{ title: "📅 新的預約諮詢", description: text.slice(0, 4000), color: GOLD,
        author: { name: "A.R.T.H.U.R.｜東石預約", icon_url: AV }, footer: { text: "A.R.T.H.U.R." }, timestamp: new Date().toISOString() }],
      components: [{ type: 1, components: btns }] }) });
    out.push({ ok: r.ok, status: r.status });
  }
  return json({ sent: out });
});
