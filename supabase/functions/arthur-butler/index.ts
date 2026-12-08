// ============================================================
// 亞瑟主動做事（主人 115/12/08「同時上線」）
//  task "tick"  每 5 分鐘：
//    1. 見客戶前 30 分鐘遞小抄（保單、家人、上次聯絡、未結事項、兩三句談話重點）
//    2. 見完客戶追一句「談得如何？要跟進什麼？」（寫進 arthur_chat，主人回覆後亞瑟會記成聯絡紀錄）
//  task "daily" 每天 10:05：
//    3. 保障缺口雷達（每週三）：挑兩位值得回訪的客戶
//    4. 明天約了客戶：先擬好確認訊息，主人複製送出
//    5. 家人朋友 7 天後生日：提早說，附禮物點子
// 客戶行程 = 日日裡東逵或兩人的行程，標題含客戶姓名，或含「客戶／諮詢／見面／約訪／簽約」。
// 只私訊 Discord，不對外發任何訊息。排程帶 x-cron-token；body {dry_run:true} 只回報。
// ============================================================
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.117.3";

const MAIN = "0d71bf91-b41e-4410-ad1e-cf973cd15e0a";
const MODEL = Deno.env.get("ARTHUR_MODEL") || "claude-sonnet-5-5";
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
const DAY = 86400_000;
const tp = (d = Date.now()) => new Date(d + 8 * 3600_000);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const md = (s: string) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
const WD = "日一二三四五六";
const money = (n: number) => Math.round(n).toLocaleString("en-US");
const MEET = /客戶|諮詢|見面|約訪|簽約|拜訪|健診/;

type Ev = { id: string; who: string; title: string; day: string; start_time: string | null; end_time: string | null; place: string | null };
type Client = { name: string; d: Record<string, any> };

async function clients(db: SupabaseClient): Promise<Client[]> {
  const { data } = await db.from("clients").select("data").eq("owner", MAIN);
  return (data ?? []).map((r: any) => ({ name: String(r.data?.name ?? "").trim(), d: r.data ?? {} })).filter((c) => c.name.length >= 2);
}
function whoIn(title: string, list: Client[]) { return list.filter((c) => title.includes(c.name)).sort((a, b) => b.name.length - a.name.length)[0] ?? null; }

async function claim(db: SupabaseClient, kind: string, ref: string, day: string) {
  const { error } = await db.from("jarvis_push_log").insert({ owner: MAIN, kind, ref, sent_on: day });
  return !error;
}
async function dm(db: SupabaseClient, text: string, intoChat = false) {
  const bot = Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
  const { data: d } = await db.from("arthur_discord").select("discord_user_id").eq("owner", MAIN).maybeSingle();
  if (!bot || !d?.discord_user_id) return false;
  const H = { Authorization: `Bot ${bot}`, "Content-Type": "application/json" };
  const ch = await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: H, body: JSON.stringify({ recipient_id: d.discord_user_id }) });
  if (!ch.ok) return false;
  const id = (await ch.json()).id;
  for (let i = 0; i < text.length; i += 1900) {
    const r = await fetch(`https://discord.com/api/v10/channels/${id}/messages`, { method: "POST", headers: H, body: JSON.stringify({ content: text.slice(i, i + 1900) }) });
    if (!r.ok) return false;
  }
  // 寫進對話紀錄，主人直接回覆時亞瑟知道在講哪件事
  if (intoChat) await db.from("arthur_chat").insert({ owner: MAIN, role: "assistant", content: text, channel: "Discord" });
  return true;
}
async function ask(db: SupabaseClient, sys: string, user: string, maxTokens = 400) {
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return "";
  const { data: b } = await db.from("arthur_brain").select("spent_usd, cap_usd").eq("owner", MAIN).maybeSingle();
  if (b && Number(b.spent_usd) >= Number(b.cap_usd)) return "";
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system: sys, messages: [{ role: "user", content: user }] }), signal: AbortSignal.timeout(40_000),
    });
    if (!r.ok) return "";
    const j = await r.json(), u = j.usage ?? {};
    const cost = (u.input_tokens ?? 0) * 2e-6 + (u.output_tokens ?? 0) * 10e-6;
    if (b) await db.from("arthur_brain").update({ spent_usd: Number(b.spent_usd) + cost }).eq("owner", MAIN);
    return ((j.content ?? []) as { text?: string }[]).map((c) => c.text ?? "").join("").trim();
  } catch { return ""; }
}

// 保單概況：主約與附約的分類（cat1/cat2）＋商品名稱判斷保障類別
const COVER: [string, RegExp][] = [["壽險", /壽險/], ["醫療", /醫療|住院|手術|實支/], ["重大疾病", /重大|重疾|特定傷病/], ["癌症", /癌/], ["長照失能", /長照|長期照顧|失能|扶助/], ["意外", /意外|傷害|骨折/]];
function profile(c: Client) {
  const pols = (Array.isArray(c.d.policies) ? c.d.policies : []).filter((p: any) => !p?.life?.status || ["正常", "繳清"].includes(p.life.status));
  const parts: { cat1: string; text: string }[] = [];
  for (const p of pols) {
    const mn = p?.life?.main ?? {};
    parts.push({ cat1: String(mn.cat1 ?? ""), text: `${mn.cat1 ?? ""} ${mn.cat2 ?? ""} ${p.main_name ?? mn.name ?? ""}` });
    for (const r of Array.isArray(p?.life?.riders) ? p.life.riders : []) parts.push({ cat1: String(r?.cat1 ?? ""), text: `${r?.cat1 ?? ""} ${r?.cat2 ?? ""} ${r?.name ?? ""}` });
  }
  // 意外險的「失能」不算長照失能保障
  const has = COVER.filter(([k, re]) => parts.some((x) => re.test(x.text) && !(k === "長照失能" && /意外/.test(x.cat1)))).map(([k]) => k);
  const premium = pols.reduce((s: number, p: any) => s + (p.currency && p.currency !== "TWD" ? 0 : Number(p.total_premium || 0)), 0);
  return { pols, has, gaps: COVER.map(([k]) => k).filter((k) => !has.includes(k)), premium };
}

async function lastContact(db: SupabaseClient, name: string) {
  const { data } = await db.from("arthur_contacts").select("happened_on, kind, note").eq("owner", MAIN).eq("client_name", name).order("happened_on", { ascending: false }).limit(2);
  return data ?? [];
}

// ---------- 1 & 2：見客戶前後 ----------
async function tick(db: SupabaseClient, dry: boolean) {
  const now = tp(), today = iso(now), m = now.getUTCHours() * 60 + now.getUTCMinutes();
  const { data: evs } = await db.from("cal_events").select("id, who, title, day, start_time, end_time, place").eq("calendar", "home").eq("day", today).neq("who", "ping");
  const list = await clients(db), out: Record<string, unknown>[] = [];
  for (const e of (evs ?? []) as Ev[]) {
    if (!e.start_time) continue;
    const c = whoIn(e.title, list);
    if (!c && !MEET.test(e.title)) continue;
    const st = mins(e.start_time), en = e.end_time ? mins(e.end_time) : st + 60, label = c?.name ?? e.title;
    // 1. 小抄：開始前 25～35 分鐘
    if (st - m > 0 && st - m <= 35) {
      if (!dry && !(await claim(db, "prep", e.id, today))) continue;
      let text = `🗂 先生，${e.start_time.slice(0, 5)} 要見 **${label}**${e.place ? `（${e.place}）` : ""}，小抄給您：`;
      if (c) {
        const p = profile(c), lc = await lastContact(db, c.name);
        const { data: cl } = await db.from("arthur_claims").select("what, last_update_on").eq("owner", MAIN).eq("client_name", c.name).eq("status", "open");
        text += [
          `\n・${c.d.actual_age ? `${c.d.actual_age} 歲` : ""}${c.d.birthday ? `，生日 ${md(String(c.d.birthday))}` : ""}${Array.isArray(c.d.groups) && c.d.groups.length ? `，${c.d.groups.join("、")}` : ""}`,
          `・有效保單 ${p.pols.length} 張${p.premium ? `，年繳約 NT$ ${money(p.premium)}` : ""}${p.pols.length ? `：${p.pols.slice(0, 4).map((x: any) => x.main_name).join("、")}${p.pols.length > 4 ? "…" : ""}` : ""}`,
          `・已有：${p.has.join("、") || "（看不出來）"}；可能缺：${p.gaps.join("、") || "無明顯缺口"}`,
          lc.length ? `・上次聯絡：${lc[0].happened_on}（${lc[0].kind}${lc[0].note ? `：${lc[0].note}` : ""}）` : "・還沒有聯絡紀錄",
          (cl ?? []).length ? `・理賠進行中：${(cl ?? []).map((x: any) => x.what).join("、")}` : "",
        ].filter(Boolean).join("\n");
        const tip = await ask(db, "你是保險業務員的私人管家。根據客戶資料給兩到三句今天可以聊的重點，口吻精簡，不推銷、不說教，用繁體中文，每句一行以「・」開頭，不要其他文字。", text, 250);
        if (tip) text += `\n\n💡 可以聊：\n${tip}`;
      } else text += "\n・這位還不在客戶名單裡；見完跟我說一聲，我幫您記下。";
      if (dry) { out.push({ prep: text }); continue; }
      out.push({ prep: label, sent: await dm(db, text, true) });
    }
    // 2. 見完追一句：結束後 5～20 分鐘
    if (m - en >= 5 && m - en <= 20) {
      if (!dry && !(await claim(db, "debrief", e.id, today))) continue;
      const text = `先生，跟 **${label}** 談得如何？\n有什麼要跟進的（下次聯絡時間、要準備的資料、對方的狀況），直接回我一兩句，我幫您記下。`;
      if (dry) { out.push({ debrief: text }); continue; }
      out.push({ debrief: label, sent: await dm(db, text, true) });
    }
  }
  return out;
}

// ---------- 3、4、5：每天 10:05 ----------
async function daily(db: SupabaseClient, dry: boolean, force = false) {
  const now = tp(), today = iso(now), tomorrow = iso(tp(Date.now() + DAY)), out: Record<string, unknown>[] = [];
  const list = await clients(db);
  // 4. 明天約了客戶
  const { data: evs } = await db.from("cal_events").select("id, who, title, day, start_time, end_time, place").eq("calendar", "home").eq("day", tomorrow).neq("who", "ping");
  for (const e of (evs ?? []) as Ev[]) {
    const c = whoIn(e.title, list);
    if (!c && !MEET.test(e.title)) continue;
    if (!dry && !(await claim(db, "confirm", e.id, today))) continue;
    const t = tp(Date.parse(`${tomorrow}T00:00:00Z`)), when = `明天（${md(tomorrow)} 週${WD[t.getUTCDay()]}）${e.start_time ? ` ${e.start_time.slice(0, 5)}` : ""}`;
    const who = c ? `${c.name.length >= 3 ? c.name.slice(1) : c.name}` : "您";
    const draft = `${who}您好，跟您確認${when}${e.place ? `在${e.place}` : ""}的約，我會準時到。如果時間有變動再跟我說，謝謝！\n東逵`;
    const text = `📅 先生，明天約了 **${c?.name ?? e.title}**。確認訊息幫您擬好了，長按複製就能傳：\n\n${draft}`;
    if (dry) { out.push({ confirm: text }); continue; }
    out.push({ confirm: c?.name ?? e.title, sent: await dm(db, text) });
  }
  // 3. 保障缺口雷達（每週三）
  if (now.getUTCDay() === 3 || force) {
    const ref = `${today}`;
    if (dry || await claim(db, "radar", ref, today)) {
      const { data: ct } = await db.from("arthur_contacts").select("client_name, happened_on").eq("owner", MAIN).gte("happened_on", iso(tp(Date.now() - 90 * DAY)));
      const recent = new Set((ct ?? []).map((x: any) => x.client_name));
      const { data: past } = await db.from("jarvis_push_log").select("ref").eq("owner", MAIN).eq("kind", "radar-pick").gte("sent_on", iso(tp(Date.now() - 120 * DAY)));
      const picked = new Set((past ?? []).map((x: any) => x.ref));
      const scored = list.filter((c) => !recent.has(c.name) && !picked.has(c.name)).map((c) => {
        const p = profile(c), age = Number(c.d.actual_age || 0), why: string[] = [];
        if (p.pols.length && p.gaps.includes("醫療")) why.push("沒有醫療險");
        if (p.pols.length && p.gaps.includes("長照失能") && age >= 35) why.push(`${age} 歲還沒有長照／失能保障`);
        if (p.pols.length && p.gaps.includes("癌症") && p.gaps.includes("重大疾病")) why.push("沒有癌症或重大疾病保障");
        if ([29, 39, 49, 59].includes(age)) why.push(`今年 ${age} 歲，明年保費級距會變`);
        return { c, why, score: why.length };
      }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 2);
      if (scored.length) {
        const text = `🎯 先生，這週值得回訪的兩位（照保單看出來的缺口）：\n${scored.map((x) => `・**${x.c.name}**：${x.why.join("；")}`).join("\n")}\n\n想約的話跟我說，我可以先擬一則問候訊息。`;
        if (dry) out.push({ radar: text });
        else { for (const x of scored) await claim(db, "radar-pick", x.c.name, today); out.push({ radar: scored.map((x) => x.c.name), sent: await dm(db, text, true) }); }
      }
    }
  }
  // 5. 家人朋友 7 天後生日
  const target = iso(tp(Date.now() + 7 * DAY)).slice(5);
  const [{ data: fam }, { data: st }] = await Promise.all([
    db.from("arthur_family").select("name, relation, birthday, notes").eq("owner", MAIN),
    db.from("jarvis_state").select("data").eq("owner", MAIN).maybeSingle(),
  ]);
  const people = [...(fam ?? []).map((f: any) => ({ name: f.name, rel: f.relation || "家人", birthday: f.birthday, notes: f.notes })),
    ...(((st?.data as any)?.people ?? []) as any[]).filter((p) => p.group !== "客戶").map((p) => ({ name: p.name, rel: p.group || "朋友", birthday: p.birthday, notes: "" }))];
  const seen = new Set<string>();
  for (const p of people) {
    if (!p.birthday || String(p.birthday).slice(5, 10) !== target || seen.has(p.name)) continue;
    seen.add(p.name);
    if (!dry && !(await claim(db, "bday7", p.name, today))) continue;
    const gift = await ask(db, "你是私人管家。替主人想三個送禮點子，實在、不浮誇，預算從小到大，每個一行以「・」開頭，繁體中文，不要其他文字。", `對象：${p.name}（${p.rel}）${p.notes ? `；備註：${p.notes}` : ""}`, 200);
    const text = `🎁 先生，**${p.name}**（${p.rel}）7 天後（${md(iso(tp(Date.now() + 7 * DAY)))}）生日，提早跟您說。${gift ? `\n\n送禮點子：\n${gift}` : ""}`;
    if (dry) { out.push({ bday: text }); continue; }
    out.push({ bday: p.name, sent: await dm(db, text) });
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  try {
    if (body.task === "daily") return json({ daily: await daily(db, !!body.dry_run, !!body.force_radar) });
    return json({ tick: await tick(db, !!body.dry_run) });
  } catch (e) { return json({ error: String(e) }, 500); }
});
