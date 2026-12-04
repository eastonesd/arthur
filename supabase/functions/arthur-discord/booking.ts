// 東石預約諮詢：亞瑟管理箱型時間（booking_box → booking_slots），客戶從 eastone.com/book.html 預約（bookings）
//   /boxtime            設定每週固定的箱型時間，存檔後立刻排出本週剩下＋下週的時段，按「開放」才會出現在預約頁
//   {task:"booking-new"}    客戶送出預約時由資料庫呼叫：發到 A.R.T.H.U.R. 頻道，附「確認首選／確認備選／婉拒」
//   {task:"booking-daily"}  每天 20:00：明天的面談提醒先在 LINE 確認、問今天的面談有沒有到、等太久沒確認的預約；
//                           週六另外排下週時段請主人確認
// 行事曆有行程的時段不開放（資料庫 booking_conflicts），確認後的面談會寫進 A.R.T.H.U.R. 行事曆
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.117.3";
import { AVATAR, bot, GOLD, privateTargets, RED } from "./shared.ts";
import { loadState, newId, saveState, type Agenda } from "./todo.ts";
import { niceDate, parseTime, todayTaipei } from "./when.ts";

const WD = "日一二三四五六";
const BOOK_URL = "https://eastonesd.github.io/eastone.com/book.html";
type Box = { weekday: number; start_time: string; minutes: number };
type Slot = { id: string; start_at: string; minutes: number; status: string };

// ---------- 時間工具（一律台北時間） ----------
const tp = (isoTs: string) => new Date(Date.parse(isoTs) + 8 * 3600_000);   // 用 UTC 欄位讀台北時間
const slotDate = (s: { start_at: string }) => tp(s.start_at).toISOString().slice(0, 10);
const slotTime = (s: { start_at: string }) => tp(s.start_at).toISOString().slice(11, 16);
export const slotText = (s: { start_at: string } | null | undefined) => (s ? `${niceDate(slotDate(s))} ${slotTime(s)}` : "—");
const addDays = (isoDate: string, n: number) => new Date(Date.parse(isoDate + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// ---------- 箱型時間範本 ----------
export function boxToText(rows: Box[]) {
  return rows.slice().sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7) || a.start_time.localeCompare(b.start_time))
    .map((r) => `${WD[r.weekday]} ${r.start_time.slice(0, 5)}${r.minutes !== 90 ? ` ${r.minutes}` : ""}`).join("\n");
}
// 一行一個：「二 20:00」「週六 下午2點 120」（最後的數字＝分鐘，預設 90）
export function parseBox(text: string): { rows: Box[]; bad: string[] } {
  const rows: Box[] = [], bad: string[] = [];
  for (const raw of text.split(/[\n,，、;；]+/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(?:週|周|星期|禮拜|拜)?([一二三四五六日天])\s*(.+?)(?:\s+(\d{2,3})\s*(?:分鐘|分)?)?$/);
    const t = m ? parseTime(m[2]) : null;
    if (!m || !t) { bad.push(line); continue; }
    const minutes = m[3] ? Math.min(240, Math.max(30, +m[3])) : 90;
    rows.push({ weekday: m[1] === "天" ? 0 : WD.indexOf(m[1]), start_time: t, minutes });
  }
  return { rows, bad };
}
export async function boxRows(db: SupabaseClient): Promise<Box[]> {
  const { data, error } = await db.from("booking_box").select("weekday, start_time, minutes");
  if (error) throw new Error(error.message);
  return (data ?? []) as Box[];
}
export async function boxModal(db: SupabaseClient) {
  const cur = boxToText(await boxRows(db));
  return { type: 9, data: { custom_id: "boxtime", title: "A.R.T.H.U.R.：每週箱型時間", components: [{ type: 1, components: [{
    type: 4, custom_id: "box", label: "一行一個時段（星期 時間 分鐘）", style: 2, required: false, max_length: 1000,
    placeholder: "二 20:00\n四 14:00 120\n六 下午2點", ...(cur ? { value: cur } : {}),
  }] }] } };
}
export async function boxSave(db: SupabaseClient, owner: string, text: string) {
  const { rows, bad } = parseBox(text);
  if (bad.length) return { ok: false, title: "有幾行我看不懂", text: `${bad.map((b) => `・${b}`).join("\n")}\n\n格式：一行一個，「星期 時間 分鐘」，例：\n二 20:00\n四 下午2點 120` };
  const del = await db.from("booking_box").delete().gte("weekday", 0);
  if (del.error) throw new Error(del.error.message);
  if (rows.length) { const ins = await db.from("booking_box").insert(rows); if (ins.error) throw new Error(ins.error.message); }
  // 範本改了：還沒開放的提案時段全部重排
  await db.from("booking_slots").delete().eq("status", "proposed");
  const plan = await planUntil(db, owner, addDays(nextMonday(), 6));
  return { ok: true, title: rows.length ? "箱型時間已更新" : "箱型時間已清空", text: rows.length ? `每週：\n${boxToText(rows)}\n\n${plan.text}` : "預約頁將不再出現新時段。", components: plan.components };
}

// ---------- 排時段 ----------
const nextMonday = () => { const t = todayTaipei(); const wd = new Date(t + "T00:00:00Z").getUTCDay(); return addDays(t, ((8 - wd) % 7) || 7); };
// 從現在到 until（含）依範本產生「提案」時段；跟行程衝突的不排，列出來給主人看
async function planUntil(db: SupabaseClient, _owner: string, until: string) {
  const box = await boxRows(db);
  const today = todayTaipei();
  const made: string[] = [], clash: string[] = [];
  if (box.length) {
    const { data: exist } = await db.from("booking_slots").select("start_at").gte("start_at", new Date().toISOString());
    const have = new Set((exist ?? []).map((x: { start_at: string }) => Date.parse(x.start_at)));
    const rows: { start_at: string; minutes: number; status: string }[] = [];
    for (let d = today; d <= until; d = addDays(d, 1)) {
      const wd = new Date(d + "T00:00:00Z").getUTCDay();
      for (const b of box.filter((x) => x.weekday === wd)) {
        const start = `${d}T${b.start_time.slice(0, 5)}:00+08:00`;
        if (Date.parse(start) < Date.now() + 20 * 3600_000 || have.has(Date.parse(start))) continue;
        const { data: busy } = await db.rpc("booking_conflicts", { p_start: start, p_minutes: b.minutes });
        if (busy) { clash.push(`${niceDate(d)} ${b.start_time.slice(0, 5)}`); continue; }
        rows.push({ start_at: start, minutes: b.minutes, status: "proposed" });
      }
    }
    if (rows.length) { const { error } = await db.from("booking_slots").insert(rows); if (error) throw new Error(error.message); }
  }
  const { data: props } = await db.from("booking_slots").select("start_at").eq("status", "proposed").gte("start_at", new Date().toISOString()).order("start_at");
  for (const s of props ?? []) made.push(slotText(s as Slot));
  const { data: open } = await db.from("booking_slots").select("start_at").eq("status", "open").gte("start_at", new Date().toISOString()).order("start_at");
  const text = [
    !box.length ? "⚠️ 先生，還沒設定箱型時間。輸入 /boxtime 設定每週固定可面談的時段。" : "",
    made.length ? `**待您確認的時段**\n${made.map((x) => `・${x}`).join("\n")}` : box.length ? "沒有新的時段需要確認。" : "",
    clash.length ? `\n**跟行程撞期，沒有排**\n${clash.map((x) => `・${x}`).join("\n")}` : "",
    (open ?? []).length ? `\n目前已開放 ${(open ?? []).length} 個時段。` : "",
    made.length ? "\n按「開放」後才會出現在預約頁。" : "",
  ].filter(Boolean).join("\n");
  const components = made.length ? [{ type: 1, components: [
    { type: 2, style: 3, label: `開放這 ${made.length} 個時段`, custom_id: "box-open" },
    { type: 2, style: 2, label: "修改箱型時間", custom_id: "box-edit" },
  ] }] : [];
  return { text, components, count: made.length };
}
// 主人排好的一批箱型時段（已寫成 proposed）：按日期列出，附「開放」按鈕
export async function boxPost(db: SupabaseClient, link: any, title = "箱型時間待確認") {
  const ch = await privateTargets(link);
  if (!ch.length) return { error: "沒有 A.R.T.H.U.R. 頻道" };
  const { data } = await db.from("booking_slots").select("start_at, minutes").eq("status", "proposed").gte("start_at", new Date().toISOString()).order("start_at");
  const rows = (data ?? []) as { start_at: string; minutes: number }[];
  if (!rows.length) return { count: 0 };
  const byDay = new Map<string, string[]>();
  for (const s of rows) {
    const end = new Date(Date.parse(s.start_at) + s.minutes * 60_000).toISOString();
    const k = slotDate(s);
    byDay.set(k, [...(byDay.get(k) ?? []), `${slotTime(s)}–${slotTime({ start_at: end })}`]);
  }
  const text = [...byDay].map(([d, t]) => `・${niceDate(d)}　${t.join("、")}`).join("\n")
    + `\n\n共 ${rows.length} 個時段。按「開放」後才會出現在預約頁。`;
  const r = await post(ch, { title, text }, [{ type: 1, components: [
    { type: 2, style: 3, label: `開放這 ${rows.length} 個時段`, custom_id: "box-open" },
  ] }]);
  return { count: rows.length, post: r };
}

export async function boxOpen(db: SupabaseClient) {
  const { data, error } = await db.from("booking_slots").update({ status: "open" }).eq("status", "proposed").gte("start_at", new Date().toISOString()).select("start_at");
  if (error) throw new Error(error.message);
  const list = (data ?? []).sort((a: { start_at: string }, b: { start_at: string }) => a.start_at.localeCompare(b.start_at)).map((s: { start_at: string }) => `・${slotText(s)}`);
  return `✅ 已開放 ${list.length} 個時段，客戶現在可以在預約頁選了：\n${list.join("\n")}\n\n預約頁：${BOOK_URL}`;
}

// ---------- 發訊息到 A.R.T.H.U.R. 頻道 ----------
// 預約含客戶姓名電話：私訊主人，私訊不通才發到頻道
async function post(targets: string[], e: { title: string; text: string; color?: number }, components: unknown[] = []) {
  let last = { ok: false, status: 0, text: "沒有可用的頻道" };
  for (const channelId of targets) {
    const r = await bot(`/channels/${channelId}/messages`, { method: "POST", body: JSON.stringify({ embeds: [{
      title: e.title.slice(0, 256), description: e.text.slice(0, 4000), color: e.color ?? GOLD,
      author: { name: "A.R.T.H.U.R.｜東石預約", icon_url: AVATAR.arthur }, footer: { text: "A.R.T.H.U.R." }, timestamp: new Date().toISOString(),
    }], components }) });
    last = { ok: r.ok, status: r.status, text: r.ok ? "" : (await r.text()).slice(0, 200) };
    if (r.ok) break;
  }
  return last;
}

// ---------- 預約 ----------
async function loadBooking(db: SupabaseClient, id: string) {
  const { data: b, error } = await db.from("bookings").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!b) throw new Error("找不到這筆預約");
  const ids = [b.slot_id, b.slot2_id, b.confirmed_slot].filter(Boolean);
  const { data: slots } = ids.length ? await db.from("booking_slots").select("*").in("id", ids) : { data: [] };
  const S = new Map((slots ?? []).map((s: Slot) => [s.id, s]));
  return { b, s1: S.get(b.slot_id) as Slot | undefined, s2: S.get(b.slot2_id) as Slot | undefined, sc: S.get(b.confirmed_slot) as Slot | undefined };
}
const phoneText = (p: string) => p.replace(/^(\d{4})(\d{3})(\d{3})$/, "$1-$2-$3");
function bookingCard(b: any, s1?: Slot, s2?: Slot) {
  return [
    `**${b.name}**　${phoneText(b.phone)}${b.line_name ? `　LINE：${b.line_name}` : ""}`,
    `想了解：${(b.topics ?? []).join("、") || "—"}`,
    `家庭：${b.family || "—"}　保單：${b.policy_count || "—"}`,
    `會面：${b.mode}${b.area ? `（${b.area}）` : ""}`,
    `首選：${slotText(s1)}${s2 ? `\n備選：${slotText(s2)}` : ""}${b.other_time ? `\n其他時間：${b.other_time}` : ""}`,
    b.note ? `備註：${b.note}` : "",
    b.source ? `來源：${b.source}` : "",
  ].filter(Boolean).join("\n");
}
export async function bookingNew(db: SupabaseClient, link: any, id: string) {
  const ch = await privateTargets(link);
  if (!ch.length) return { error: "沒有 A.R.T.H.U.R. 頻道" };
  const { b, s1, s2 } = await loadBooking(db, id);
  const btns = [
    ...(s1 ? [{ type: 2, style: 3, label: `確認首選 ${slotDate(s1).slice(5).replace("-", "/")} ${slotTime(s1)}`, custom_id: `bk-ok:${id}:1` }] : []),
    ...(s2 ? [{ type: 2, style: 1, label: `改約備選 ${slotDate(s2).slice(5).replace("-", "/")} ${slotTime(s2)}`, custom_id: `bk-ok:${id}:2` }] : []),
    { type: 2, style: 4, label: "婉拒", custom_id: `bk-no:${id}` },
  ];
  return await post(ch, { title: "📅 新的預約諮詢", text: `${bookingCard(b, s1, s2)}\n\n先生，請確認時段。客戶看到的說明是：加 LINE 傳「預約」，我們一個工作天內回覆確認。` }, [{ type: 1, components: btns }]);
}
export async function bookingConfirm(db: SupabaseClient, owner: string, id: string, which: "1" | "2") {
  const { b, s1, s2 } = await loadBooking(db, id);
  if (b.status !== "new") return `這筆預約已經處理過了（${b.status}）。`;
  const pick = which === "2" ? s2 : s1, other = which === "2" ? s1 : s2;
  if (!pick) return "找不到這個時段。";
  if (pick.status === "booked") return `${slotText(pick)} 已經被別人約走了，請改約其他時間。`;
  await db.from("booking_slots").update({ status: "booked" }).eq("id", pick.id);
  if (other && other.status === "held") await db.from("booking_slots").update({ status: "open" }).eq("id", other.id);
  // 寫進 A.R.T.H.U.R. 行事曆
  const data = await loadState(db, owner);
  const agenda: Agenda[] = Array.isArray(data.agenda) ? data.agenda : [];
  const aid = newId();
  agenda.push({ id: aid, date: slotDate(pick), time: slotTime(pick), title: `東石諮詢｜${b.name}（${b.mode}）`, where: b.area || "", u: Date.now() });
  await saveState(db, owner, { ...data, agenda });
  await db.from("bookings").update({ status: "confirmed", confirmed_slot: pick.id, agenda_id: aid }).eq("id", id);
  return `✅ 已確認：**${b.name}**　${slotText(pick)}（${b.mode}${b.area ? `，${b.area}` : ""}）\n已排進行事曆。\n\n下一步：他加 LINE 傳「預約」時，請回覆確認時間與地點。前一天晚上我會再提醒您跟他確認。`;
}
export async function bookingDecline(db: SupabaseClient, id: string) {
  const { b, s1, s2 } = await loadBooking(db, id);
  if (b.status !== "new") return `這筆預約已經處理過了（${b.status}）。`;
  for (const s of [s1, s2]) if (s && s.status === "held") await db.from("booking_slots").update({ status: "open" }).eq("id", s.id);
  await db.from("bookings").update({ status: "declined" }).eq("id", id);
  return `已婉拒 ${b.name} 的預約，時段已重新開放。記得在 LINE 跟他說一聲，可以另約時間。`;
}
export async function bookingAttend(db: SupabaseClient, id: string, came: boolean) {
  const { b, sc } = await loadBooking(db, id);
  await db.from("bookings").update({ status: came ? "done" : "no_show" }).eq("id", id);
  return came ? `✅ ${b.name}（${slotText(sc)}）已到場。` : `❌ ${b.name}（${slotText(sc)}）記為放鳥。下次若再預約，我會提醒您。`;
}

// 每天 20:00
export async function bookingDaily(db: SupabaseClient, link: any) {
  const ch = await privateTargets(link);
  if (!ch.length) return { error: "沒有 A.R.T.H.U.R. 頻道" };
  const out: Record<string, unknown> = {};
  const today = todayTaipei(), tomorrow = addDays(today, 1);
  const { data: conf } = await db.from("bookings").select("id, name, phone, mode, area, line_name, confirmed_slot, asked_attend, status").eq("status", "confirmed");
  const ids = (conf ?? []).map((b: any) => b.confirmed_slot).filter(Boolean);
  const { data: slots } = ids.length ? await db.from("booking_slots").select("*").in("id", ids) : { data: [] };
  const S = new Map((slots ?? []).map((s: Slot) => [s.id, s]));

  // 1. 明天的面談：提醒先在 LINE 確認
  const tmr = (conf ?? []).filter((b: any) => S.get(b.confirmed_slot) && slotDate(S.get(b.confirmed_slot)!) === tomorrow)
    .sort((a: any, b: any) => S.get(a.confirmed_slot)!.start_at.localeCompare(S.get(b.confirmed_slot)!.start_at));
  if (tmr.length) out.tomorrow = await post(ch, { title: `明天有 ${tmr.length} 場面談`, text:
    tmr.map((b: any) => `・${slotTime(S.get(b.confirmed_slot)!)}　**${b.name}**（${b.mode}${b.area ? `，${b.area}` : ""}）${phoneText(b.phone)}${b.line_name ? `｜LINE：${b.line_name}` : ""}`).join("\n")
    + "\n\n先生，請今晚在 LINE 跟他們確認：「明天見，方便的話回個『確認』」。沒回覆的明早再問一次，還是沒回就把時段讓出來。" });

  // 2. 已經過了的面談：問有沒有到（每筆只問一次）
  const past = (conf ?? []).filter((b: any) => !b.asked_attend && S.get(b.confirmed_slot) && Date.parse(S.get(b.confirmed_slot)!.start_at) < Date.now());
  for (const b of past) {
    const s = S.get(b.confirmed_slot)!;
    await post(ch, { title: "這場面談有到嗎？", text: `**${b.name}**　${slotText(s)}（${b.mode}）` }, [{ type: 1, components: [
      { type: 2, style: 3, label: "到了", custom_id: `bk-att:${b.id}:1` }, { type: 2, style: 4, label: "放鳥", custom_id: `bk-att:${b.id}:0` },
    ] }]);
    await db.from("bookings").update({ asked_attend: true }).eq("id", b.id);
  }
  out.asked = past.length;

  // 3. 超過一天還沒確認的預約
  const { data: wait } = await db.from("bookings").select("name, created_at").eq("status", "new").lt("created_at", new Date(Date.now() - 864e5).toISOString());
  if ((wait ?? []).length) out.waiting = await post(ch, { title: `有 ${(wait ?? []).length} 筆預約還沒確認`, color: RED,
    text: (wait ?? []).map((b: any) => `・${b.name}（${niceDate(tp(b.created_at).toISOString().slice(0, 10))} 送出）`).join("\n") + "\n\n往上找「新的預約諮詢」那則按確認或婉拒。陌生客戶的熱度只有幾天。" });

  // 4. 週六：排下週時段請主人確認，附近 30 天放鳥率
  if (new Date(today + "T00:00:00Z").getUTCDay() === 6) {
    const plan = await planUntil(db, link.owner, addDays(nextMonday(), 6));
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const { data: done } = await db.from("bookings").select("status").in("status", ["done", "no_show"]).gte("created_at", since);
    const n = (done ?? []).length, ns = (done ?? []).filter((x: any) => x.status === "no_show").length;
    out.plan = await post(ch, { title: "下週箱型時間", text: plan.text + (n ? `\n\n近 30 天：${n} 場面談，放鳥 ${ns} 場（${Math.round((ns / n) * 100)}%）。` : "") }, plan.components);
  }
  return out;
}
export async function boxPlanNow(db: SupabaseClient, owner: string) {
  return await planUntil(db, owner, addDays(nextMonday(), 6));
}

