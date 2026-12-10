// ============================================================
// 亞瑟的腦（主人 115/12/08）
//  task "poll"  每分鐘：讀主人傳給亞瑟的 DC 私訊 → 回覆
//  task "watch" 每天 10:30、20:30：亞瑟的眼睛，主動提醒（同一件事最多兩次，說「知道了」就收手）
//  task "chat"  App／手機版對話（帶主人登入憑證）
// 雙手：查詢類工具直接用；會改資料的動作一律先「提議」存成待確認，主人同意後才執行，並記進 arthur_actions。
// 預設關閉（arthur_brain.enabled），每月花費上限 cap_usd。
// Secrets：DISCORD_BOT_TOKEN、ANTHROPIC_API_KEY；選填 ARTHUR_MODEL、ARTHUR_RATE_IN、ARTHUR_RATE_OUT
// ============================================================
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.117.3";

const MODEL = Deno.env.get("ARTHUR_MODEL") || "claude-sonnet-5-5";
const RATE_IN = Number(Deno.env.get("ARTHUR_RATE_IN") || 2) / 1e6;
const RATE_OUT = Number(Deno.env.get("ARTHUR_RATE_OUT") || 10) / 1e6;
const RAW = "https://raw.githubusercontent.com/eastonesd/arthur/main/";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

function admin() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
const H = () => ({ Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN") ?? ""}`, "Content-Type": "application/json" });
const taipei = (d = new Date()) => new Date(d.getTime() + 8 * 3600_000);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const big = (s: string) => BigInt(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const cache: Record<string, { text: string; at: number }> = {};
async function raw(path: string) {
  const c = cache[path];
  if (c && Date.now() - c.at < 10 * 60_000) return c.text;
  try { const r = await fetch(RAW + path, { cache: "no-store" }); if (r.ok) cache[path] = { text: await r.text(), at: Date.now() }; } catch { /* 用舊的 */ }
  return cache[path]?.text ?? "";
}
async function identity() { return (await raw("identity/ARTHUR.md")) || "你是亞瑟（A.R.T.H.U.R.），葉里克先生的私人 AI 管家。"; }
async function macro() {
  const t = await raw("macro-data.js");
  try { return JSON.parse(t.slice(t.indexOf("["), t.lastIndexOf("]") + 1)) as { date: string; time: string; iso: string; kind: string; title: string }[]; } catch { return []; }
}

async function dmChannel(db: SupabaseClient, owner: string, userId: string, cached?: string | null) {
  if (cached) return cached;
  const r = await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: H(), body: JSON.stringify({ recipient_id: userId }) });
  if (!r.ok) return null;
  const id = (await r.json()).id as string;
  await db.from("arthur_brain").update({ dm_channel: id }).eq("owner", owner);
  return id;
}
async function send(ch: string, text: string) {
  for (let i = 0; i < text.length; i += 1900) {
    await fetch(`https://discord.com/api/v10/channels/${ch}/messages`, { method: "POST", headers: H(), body: JSON.stringify({ content: text.slice(i, i + 1900) }) });
  }
}

// ---------- 主人的資料 ----------
type Item = { id?: string; u?: number; [k: string]: unknown };
type State = { agenda?: Item[]; todos?: Item[]; tomb?: Record<string, number>; [k: string]: unknown };
async function loadState(db: SupabaseClient, owner: string) {
  const { data } = await db.from("jarvis_state").select("data").eq("owner", owner).maybeSingle();
  return (data?.data ?? {}) as State;
}
async function saveState(db: SupabaseClient, owner: string, st: State) {
  const { error } = await db.from("jarvis_state").upsert({ owner, data: st, updated_at: new Date().toISOString() });
  if (error) throw error;
}
const live = (st: State, k: "agenda" | "todos") => (st[k] ?? []).filter((x) => !(x.id && (st.tomb ?? {})[x.id as string]));

// ---------- 工具 ----------
const TOOLS = [
  { name: "get_agenda", description: "查詢某段日期的行程（含今天）。日期格式 YYYY-MM-DD。", input_schema: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } }, required: ["from", "to"] } },
  { name: "get_todos", description: "列出未完成的待辦。", input_schema: { type: "object", properties: {} } },
  { name: "get_client_reminders", description: "東石家辦的客戶服務提醒：產險續保、保單健診、繳費期滿可活化、稅務、同意書。", input_schema: { type: "object", properties: {} } },
  { name: "get_client_due", description: "今天的客戶功課：保單週年、客戶生日、理賠進度、續保、健診、久未聯絡（每天早上 8 點更新）。", input_schema: { type: "object", properties: {} } },
  { name: "get_client_history", description: "查某位客戶的聯絡紀錄與理賠案件；name 留白則列出所有未結案理賠。", input_schema: { type: "object", properties: { name: { type: "string" } } } },
  { name: "get_client_profile", description: "某位客戶的基本資料與保單清單（生日、年齡、分組、各張保單的商品、狀態、生效日、繳別、保費），用來代擬訊息或整理資料。", input_schema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
  { name: "get_money", description: "某個月的金流：銀行自動記帳的收入、支出、依用途分類，以及收入目標與存錢目標進度。month 格式 YYYY-MM，留白是本月。", input_schema: { type: "object", properties: { month: { type: "string" } } } },
  { name: "get_macro", description: "接下來的美國重要經濟數據公布時間（FOMC、CPI、PPI、非農）。", input_schema: { type: "object", properties: {} } },
  { name: "get_decisions", description: "列出決策日記（最近 20 筆），包含待回顧的。", input_schema: { type: "object", properties: {} } },
  { name: "get_family", description: "家族記憶冊：家人資料卡與大事年表。", input_schema: { type: "object", properties: {} } },
  { name: "remember", description: "主人明確要你記住某件事時使用，立即寫入記憶庫。", input_schema: { type: "object", properties: { content: { type: "string" }, kind: { type: "string", enum: ["fact", "preference", "person", "event", "principle", "story"] }, subject: { type: "string" } }, required: ["content"] } },
  { name: "propose_actions", description: "提議會改動資料的動作，存成待確認。可一次提議多個。提議後必須在回覆中用一句話請主人確認，主人同意前不得宣稱已完成。type 可用：add_agenda{date,time?,title,where?}（加進日日共用行事曆；以萍的行程標題結尾加「咪」，主人的加「熊」）、add_todo{title,due?}、complete_todo{match}、add_decision{title,reasons?,expectation?,review_on?}、review_decision{match,outcome,lesson?}、add_family{name,relation?,birthday?,notes?}、add_timeline{happened_on?,title,story?,people?}、log_contact{name,kind?(電話/見面/訊息/拜訪),note?,date?}（主人說聯絡過某位客戶時）、add_claim{name,what,insurer?}（開一件理賠追蹤）、update_claim{match,note?,done?}（理賠有進度或結案）、set_save_goal{goal?,now?}（主人說存錢目標金額或目前已存多少時）",
    input_schema: { type: "object", properties: { summary: { type: "string", description: "一句話說明要做什麼" }, actions: { type: "array", items: { type: "object", properties: { type: { type: "string" }, params: { type: "object" } }, required: ["type", "params"] } } }, required: ["summary", "actions"] } },
  { name: "confirm_pending", description: "主人在最新一則訊息明確同意（好、可以、做吧、OK 等）時，執行待確認的動作。", input_schema: { type: "object", properties: {} } },
  { name: "cancel_pending", description: "主人不同意或改變主意時，取消待確認的動作。", input_schema: { type: "object", properties: {} } },
  { name: "silence_nudges", description: "主人對你主動提醒的事說「知道了」或請你別再提時使用，之後不再提醒這些事。", input_schema: { type: "object", properties: {} } },
];

// 行程改由「日日」共用行事曆（cal_events）提供（主人 115/12/08）；以萍的行程只列需要接送的
const calWho = (t: string) => (/熊$/.test(t) ? "dong" : /咪$/.test(t) ? "ping" : "dong");
function calRide(who: string, day: string, time: string) { if (who !== "ping") return false; const d = new Date(day + "T00:00:00Z").getUTCDay(); return !(((d === 3 || d === 4) && time === "07:30") || (d === 5 && time === "09:00")); }
async function calAgenda(db: SupabaseClient, from: string, to: string) {
  const { data } = await db.from("cal_events").select("who, title, day, start_time, place, needs_ride").eq("calendar", "home").gte("day", from).lte("day", to).order("day").order("start_time", { nullsFirst: true });
  return (data ?? []).filter((e: any) => e.who !== "ping" || e.needs_ride).map((e: any) => ({ date: e.day as string, time: e.start_time ? String(e.start_time).slice(0, 5) : "", title: (e.who === "ping" ? "接以萍・" : e.who === "both" ? "（兩人）" : "") + e.title, where: e.place || "" }));
}
async function runAction(db: SupabaseClient, owner: string, a: { type: string; params: Record<string, unknown> }) {
  const p = a.params ?? {}, s = (k: string) => (p[k] == null ? "" : String(p[k]).trim());
  const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (a.type === "add_agenda" || a.type === "add_todo" || a.type === "complete_todo") {
    const st = await loadState(db, owner);
    if (a.type === "add_agenda") {
      if (!isDate(s("date")) || !s("title")) return "行程缺日期或內容";
      const time = /^\d\d:\d\d$/.test(s("time")) ? s("time") : "", who = calWho(s("title"));
      const { error } = await db.from("cal_events").insert({ calendar: "home", who, title: s("title").slice(0, 60), day: s("date"), start_time: time || null, place: s("where").slice(0, 60) || null, needs_ride: calRide(who, s("date"), time), created_by: owner });
      return error ? "行程沒存成功" : `已加進日日：${s("date")} ${time} ${s("title")}`;
    }
    if (a.type === "add_todo") {
      if (!s("title")) return "待辦缺內容";
      st.todos = [...(st.todos ?? []), { id: uid(), title: s("title").slice(0, 80), due: isDate(s("due")) ? s("due") : "", done: false, u: Date.now() }];
      await saveState(db, owner, st); return `已加待辦：${s("title")}`;
    }
    const q = s("match"); const t = live(st, "todos").find((x) => !x.done && (x.id === q || String(x.title).includes(q)));
    if (!q || !t) return `找不到待辦「${q}」`;
    t.done = true; t.u = Date.now(); await saveState(db, owner, st); return `已完成：${t.title}`;
  }
  if (a.type === "add_decision") {
    if (!s("title")) return "決策缺內容";
    const { error } = await db.from("arthur_decisions").insert({ owner, title: s("title"), reasons: s("reasons") || null, expectation: s("expectation") || null, review_on: isDate(s("review_on")) ? s("review_on") : null });
    return error ? `決策日記失敗：${error.message}` : `已記下決策：${s("title")}`;
  }
  if (a.type === "review_decision") {
    const { data } = await db.from("arthur_decisions").select("id, title").eq("owner", owner).ilike("title", `%${s("match")}%`).order("decided_on", { ascending: false }).limit(1);
    if (!s("match") || !data?.length) return `找不到決策「${s("match")}」`;
    await db.from("arthur_decisions").update({ outcome: s("outcome"), lesson: s("lesson") || null, reviewed_at: new Date().toISOString() }).eq("id", data[0].id);
    return `已回顧：${data[0].title}`;
  }
  if (a.type === "add_family") {
    if (!s("name")) return "家人缺名字";
    const { error } = await db.from("arthur_family").insert({ owner, name: s("name"), relation: s("relation") || null, birthday: isDate(s("birthday")) ? s("birthday") : null, notes: s("notes") || null });
    return error ? `家人資料失敗：${error.message}` : `已加入家族記憶冊：${s("name")}`;
  }
  if (a.type === "add_timeline") {
    if (!s("title")) return "年表缺內容";
    const { error } = await db.from("arthur_timeline").insert({ owner, title: s("title"), story: s("story") || null, happened_on: isDate(s("happened_on")) ? s("happened_on") : null, people: Array.isArray(p.people) ? (p.people as string[]).slice(0, 20) : null });
    return error ? `年表失敗：${error.message}` : `已寫進年表：${s("title")}`;
  }
  if (a.type === "log_contact") {
    if (!s("name")) return "聯絡紀錄缺客戶名字";
    const { error } = await db.from("arthur_contacts").insert({ owner, client_name: s("name"), kind: s("kind") || "聯絡", note: s("note") || null, ...(isDate(s("date")) ? { happened_on: s("date") } : {}) });
    return error ? "聯絡紀錄沒存成功" : `已記下：${s("date") || "今天"}${s("kind") || "聯絡"}了 ${s("name")}`;
  }
  if (a.type === "add_claim") {
    if (!s("name") || !s("what")) return "理賠缺客戶或內容";
    const { error } = await db.from("arthur_claims").insert({ owner, client_name: s("name"), what: s("what"), insurer: s("insurer") || null });
    return error ? "理賠沒存成功" : `已開始追蹤 ${s("name")} 的理賠：${s("what")}`;
  }
  if (a.type === "update_claim") {
    const q = s("match");
    const { data } = await db.from("arthur_claims").select("id, client_name, what, note").eq("owner", owner).eq("status", "open").or(`client_name.ilike.%${q.replace(/[,()%]/g, "")}%,what.ilike.%${q.replace(/[,()%]/g, "")}%`).order("opened_on", { ascending: false }).limit(1);
    if (!q || !data?.length) return `找不到理賠「${q}」`;
    const c = data[0], done = p.done === true || s("done") === "true";
    const today = ymd(taipei()), note = s("note") ? `${c.note ? c.note + "\n" : ""}${today} ${s("note")}` : c.note;
    await db.from("arthur_claims").update({ last_update_on: today, note, ...(done ? { status: "done" } : {}) }).eq("id", c.id);
    return done ? `已結案：${c.client_name}（${c.what}）` : `已更新 ${c.client_name} 的理賠進度`;
  }
  if (a.type === "set_save_goal") {
    const g = Number(String(p.goal ?? "").replace(/[^\d.]/g, "")), n = Number(String(p.now ?? "").replace(/[^\d.]/g, ""));
    const upd: Record<string, number> = {};
    if (g > 0) upd.save_goal = g;
    if (n >= 0 && String(p.now ?? "") !== "") upd.save_now = n;
    if (!Object.keys(upd).length) return "沒有讀到金額";
    await db.from("arthur_brain").update(upd).eq("owner", owner);
    return `已更新存錢目標${g > 0 ? `：NT$ ${g.toLocaleString("en-US")}` : ""}${upd.save_now !== undefined ? `，目前已存 NT$ ${n.toLocaleString("en-US")}` : ""}`;
  }
  return `不認得的動作：${a.type}`;
}

type Pending = { summary: string; actions: { type: string; params: Record<string, unknown> }[]; at: number };
async function useTool(db: SupabaseClient, owner: string, name: string, input: Record<string, unknown>, channel: string, ctx: { lastNudge: string[] }) {
  const today = ymd(taipei());
  if (name === "get_agenda") {
    const f = String(input.from || today), t = String(input.to || f);
    const ev = await calAgenda(db, f, t);
    return ev.length ? ev.map((e) => `${e.date} ${e.time || "全天"} ${e.title}${e.where ? `（${e.where}）` : ""}`).join("\n") : "這段期間沒有行程。";
  }
  if (name === "get_todos") {
    const st = await loadState(db, owner);
    const td = live(st, "todos").filter((x) => !x.done);
    return td.length ? td.map((x) => `${x.title}${x.due ? `（${x.due}${String(x.due) < today ? "，已逾期" : ""}）` : ""}`).join("\n") : "沒有未完成的待辦。";
  }
  if (name === "get_client_reminders") {
    const { data } = await db.from("arthur_svc").select("items, at").eq("owner", owner).maybeSingle();
    const it = (data?.items ?? []) as { kind: string; name: string; when: string; what: string }[];
    const K: Record<string, string> = { renew: "產險續保", check: "保單健診", paid: "期滿可活化", paid2: "期滿（要被不同人）", tax: "稅務", consent: "同意書" };
    return it.length ? `（資料時間 ${String(data?.at ?? "").slice(0, 16)}）\n` + it.map((x) => `[${K[x.kind] || x.kind}] ${x.name}｜${x.when}｜${x.what}`).join("\n") : "目前沒有客戶服務提醒（或控制台還沒同步）。";
  }
  if (name === "get_client_due") {
    const { data } = await db.from("arthur_client_due").select("items, at").eq("owner", owner).maybeSingle();
    const it = (data?.items ?? []) as { kind: string; text: string }[];
    return it.length ? `（${String(data?.at ?? "").slice(0, 16)} 更新）\n` + it.map((x) => `[${x.kind}] ${x.text}`).join("\n") : "今天沒有需要處理的客戶事項。";
  }
  if (name === "get_client_history") {
    const n = String(input.name || "").trim().replace(/[,()%]/g, "");
    const [ct, cm] = await Promise.all([
      n ? db.from("arthur_contacts").select("happened_on, kind, note").eq("owner", owner).ilike("client_name", `%${n}%`).order("happened_on", { ascending: false }).limit(10) : Promise.resolve({ data: [] as any[] }),
      (n ? db.from("arthur_claims").select("client_name, what, insurer, status, opened_on, last_update_on, note").eq("owner", owner).ilike("client_name", `%${n}%`) : db.from("arthur_claims").select("client_name, what, insurer, status, opened_on, last_update_on, note").eq("owner", owner).eq("status", "open")).order("opened_on", { ascending: false }).limit(10),
    ]);
    const a = (ct.data ?? []).map((x: any) => `${x.happened_on} ${x.kind}${x.note ? `：${x.note}` : ""}`).join("\n");
    const b = (cm.data ?? []).map((x: any) => `${x.client_name}｜${x.what}${x.insurer ? `（${x.insurer}）` : ""}｜${x.status === "open" ? "進行中" : "已結案"}｜開始 ${x.opened_on}，最後進度 ${x.last_update_on}${x.note ? `｜${x.note}` : ""}`).join("\n");
    return `${n ? `聯絡紀錄：\n${a || "（沒有）"}\n\n` : ""}理賠：\n${b || "（沒有）"}`;
  }
  if (name === "get_client_profile") {
    const n = String(input.name || "").trim();
    const { data } = await db.from("clients").select("data").eq("owner", owner).ilike("data->>name", `%${n.replace(/[,()%]/g, "")}%`).limit(3);
    if (!n || !data?.length) return `找不到客戶「${n}」`;
    return data.map(({ data: d }: any) => {
      const pols = (Array.isArray(d.policies) ? d.policies : []).map((p: any) => `・${p.main_name || "保單"}｜${p.life?.status || "—"}｜生效 ${p.life?.effective_date || "—"}｜${p.life?.pay_mode || "—"}｜${p.currency && p.currency !== "TWD" ? p.currency : "NT$"} ${Number(p.total_premium || 0).toLocaleString("en-US")}`).join("\n");
      return `${d.name}｜生日 ${d.birthday || "—"}｜${d.actual_age ? `${d.actual_age} 歲` : ""}${d.gender ? `｜${d.gender}` : ""}${Array.isArray(d.groups) && d.groups.length ? `｜分組 ${d.groups.join("、")}` : ""}${d.last_checkup ? `｜上次健診 ${d.last_checkup}` : ""}\n${pols || "（沒有保單資料）"}`;
    }).join("\n\n");
  }
  if (name === "get_money") {
    const m = /^\d{4}-\d{2}$/.test(String(input.month || "")) ? String(input.month) : today.slice(0, 7);
    const end = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
    const [tx, st, br] = await Promise.all([
      db.from("arthur_tx").select("amount, direction, category, counterparty").eq("owner", owner).gte("occurred_on", `${m}-01`).lte("occurred_on", end).in("direction", ["in", "out"]),
      loadState(db, owner),
      db.from("arthur_brain").select("save_goal, save_now").eq("owner", owner).maybeSingle(),
    ]);
    const rows = (tx.data ?? []) as { amount: number; direction: string; category: string | null; counterparty: string | null }[];
    const sum = (d: string) => rows.filter((r) => r.direction === d).reduce((s, r) => s + Number(r.amount || 0), 0);
    const cat: Record<string, number> = {};
    for (const r of rows.filter((x) => x.direction === "out")) cat[r.category || "其他"] = (cat[r.category || "其他"] ?? 0) + Number(r.amount || 0);
    const led = (st.ledger ?? {}) as { income?: { date?: string; amount?: number }[]; goal?: number };
    const inc = (led.income ?? []).filter((x) => (x.date || "").startsWith(m)).reduce((s, x) => s + Number(x.amount || 0), 0);
    const f = (n: number) => `NT$ ${Math.round(n).toLocaleString("en-US")}`;
    return [`${m} 銀行自動記帳 ${rows.length} 筆：收入 ${f(sum("in"))}、支出 ${f(sum("out"))}、淨額 ${f(sum("in") - sum("out"))}`,
      Object.keys(cat).length ? `支出分類：${Object.entries(cat).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${f(v)}`).join("、")}` : "",
      `手記的業績收入 ${f(inc)}／目標 ${f(Number(led.goal) || 180000)}`,
      br.data?.save_goal ? `存錢目標 ${f(Number(br.data.save_goal))}，目前已存 ${f(Number(br.data.save_now || 0))}（${Math.round(Number(br.data.save_now || 0) / Number(br.data.save_goal) * 100)}%）` : "存錢目標還沒設定（主人說了金額就用 set_save_goal 記下）",
      "（自動記帳 115/12/08 才開始，更早的收支沒有資料）"].filter(Boolean).join("\n");
  }
  if (name === "get_macro") {
    const now = Date.now(), m = (await macro()).filter((x) => Date.parse(x.iso) > now).slice(0, 6);
    return m.length ? m.map((x) => `${x.date} ${x.time} ${x.title}`).join("\n") : "近期沒有排定的數據。";
  }
  if (name === "get_decisions") {
    const { data } = await db.from("arthur_decisions").select("decided_on, title, reasons, expectation, review_on, outcome, lesson").eq("owner", owner).order("decided_on", { ascending: false }).limit(20);
    return (data ?? []).length ? (data ?? []).map((d) => `${d.decided_on}｜${d.title}｜理由：${d.reasons ?? "—"}｜預期：${d.expectation ?? "—"}｜${d.outcome ? `結果：${d.outcome}；心得：${d.lesson ?? "—"}` : `待回顧（${d.review_on ?? "未定"}）`}`).join("\n") : "決策日記還是空的。";
  }
  if (name === "get_family") {
    const [f, t] = await Promise.all([db.from("arthur_family").select("name, relation, birthday, notes").eq("owner", owner), db.from("arthur_timeline").select("happened_on, title, story, sensitivity").eq("owner", owner).neq("sensitivity", "secret").order("happened_on")]);
    const a = (f.data ?? []).map((x) => `${x.name}（${x.relation ?? "—"}${x.birthday ? `，生日 ${x.birthday}` : ""}）${x.notes ? `：${x.notes}` : ""}`).join("\n");
    const b = (t.data ?? []).map((x) => `${x.happened_on ?? "日期未定"} ${x.title}${x.story ? `：${x.story}` : ""}`).join("\n");
    return `家人：\n${a || "（還沒有）"}\n\n年表：\n${b || "（還沒有）"}`;
  }
  if (name === "remember") {
    const c = String(input.content || "").trim(); if (!c) return "沒有內容";
    await db.from("arthur_memory").insert({ owner, content: c.slice(0, 2000), kind: (input.kind as string) || "fact", subject: (input.subject as string) || null, source: `${channel} 對話`, confidence: "stated", sensitivity: "normal" });
    await db.from("arthur_actions").insert({ owner, channel, action: "記住一件事", detail: { subject: input.subject ?? null }, confirmed: true, result: "完成" });
    return "已記住。";
  }
  if (name === "propose_actions") {
    const pending: Pending = { summary: String(input.summary || ""), actions: (input.actions as Pending["actions"]) ?? [], at: Date.now() };
    await db.from("arthur_brain").update({ pending }).eq("owner", owner);
    return "已存成待確認。請用一句話向主人確認，例如「要我這樣做嗎？」";
  }
  if (name === "confirm_pending" || name === "cancel_pending") {
    const { data } = await db.from("arthur_brain").select("pending").eq("owner", owner).maybeSingle();
    const pend = data?.pending as Pending | null;
    await db.from("arthur_brain").update({ pending: null }).eq("owner", owner);
    if (!pend || Date.now() - pend.at > 60 * 60_000) return "沒有待確認的動作（或已超過一小時失效）。";
    if (name === "cancel_pending") { await db.from("arthur_actions").insert({ owner, channel, action: `取消：${pend.summary}`, detail: pend, confirmed: false, result: "取消" }); return "已取消。"; }
    const results: string[] = [];
    for (const a of pend.actions) { try { results.push(await runAction(db, owner, a)); } catch (e) { results.push(`失敗：${String(e).slice(0, 80)}`); } }
    await db.from("arthur_actions").insert({ owner, channel, action: pend.summary || "執行動作", detail: { actions: pend.actions, results }, confirmed: true, result: results.join("；").slice(0, 300) });
    return results.join("\n");
  }
  if (name === "silence_nudges") {
    if (ctx.lastNudge.length) await db.from("arthur_nudges").update({ silenced: true }).eq("owner", owner).in("key", ctx.lastNudge);
    return ctx.lastNudge.length ? "好，這些事不再提。" : "最近沒有主動提醒過的事。";
  }
  return "不認得的工具";
}

// ---------- 背景與對話 ----------
async function context(db: SupabaseClient, owner: string) {
  const [mem, st, chat, br] = await Promise.all([
    db.from("arthur_memory").select("kind, subject, content, confidence, sensitivity").eq("owner", owner).neq("sensitivity", "secret").order("created_at"),
    loadState(db, owner),
    db.from("arthur_chat").select("role, content").eq("owner", owner).order("at", { ascending: false }).order("id", { ascending: false }).limit(20),
    db.from("arthur_brain").select("pending").eq("owner", owner).maybeSingle(),
  ]);
  const now = taipei(), today = ymd(now);
  const ev = await calAgenda(db, today, today);
  const todos = live(st, "todos").filter((t) => !t.done).sort((a, b) => String(a.due || "9").localeCompare(String(b.due || "9"))).slice(0, 10);
  const conf: Record<string, string> = { stated: "他親口說的", observed: "你觀察到的", inferred: "你推測的" };
  const memText = (mem.data ?? []).map((m) => `- [${m.subject || m.kind}] ${m.content}（${conf[m.confidence] || m.confidence}${m.sensitivity === "private" ? "；私密" : ""}）`).join("\n");
  const w = ["日", "一", "二", "三", "四", "五", "六"][now.getUTCDay()];
  const pend = br.data?.pending as Pending | null;
  const situ = [`現在是民國 ${now.getUTCFullYear() - 1911} 年 ${now.getUTCMonth() + 1} 月 ${now.getUTCDate()} 日（${w}）${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}，台北時間；今天是 ${today}。`,
    ev.length ? `今天的行程：${ev.map((e) => `${e.time || "全天"} ${e.title}`).join("；")}` : "今天沒有排定的行程。",
    todos.length ? `未完成的待辦：${todos.map((t) => `${t.title}${t.due ? `（${t.due}）` : ""}`).join("；")}` : "沒有未完成的待辦。",
    pend && Date.now() - pend.at < 3600_000 ? `【有一件待主人確認的動作】${pend.summary}` : ""].filter(Boolean).join("\n");
  const history = (chat.data ?? []).reverse().map((c) => ({ role: c.role as string, content: c.content as string }));
  return { memText, situ, history };
}

const RULES = `
## 對話規則（系統）
- 用繁體中文，像管家傳訊息：越短越好，通常一到三句；他問得多，你才說得多。打招呼或閒聊開頭只回一句問候並請他吩咐，不追問、不主動報行程或叮嚀。
- 不要使用表格；必要時才用簡短條列。
- 你有工具。查詢類（get_*）直接用，不必問。會改資料的事（加行程、加待辦、打勾、決策日記、家族記憶冊）一律先用 propose_actions 提議，再用一句話請他確認；他同意後才用 confirm_pending 執行，執行完簡短回報結果。絕不在執行前說「已經做好」。
- 他說「記住…」時用 remember。他要忘掉某件事時，請他到「亞瑟記憶」頁面刪除（那裡是真刪）。
- 他做重大決定時，可以順口問要不要記進決策日記（只問一次）。
- 你不能對外發訊息、花錢、刪資料；被要求時誠實說做不到。
- 記憶裡標示「你推測的」只是推測，不要當成事實說。
- 日期一律用民國年跟他說；呼叫工具時用 YYYY-MM-DD。
- 他要你代擬訊息（給客戶的 LINE、簡訊、Email、祝福、催件）時，先用 get_client_profile 查清楚，再直接寫好一則可以整段複製的完整稿，口吻親切專業、不推銷；你不能代發，寫完提醒他自己複製送出。
- 他說聯絡過某位客戶、理賠有進度、存錢目標或已存金額時，用 propose_actions 記下來（log_contact、add_claim、update_claim、set_save_goal）。`;

async function callModel(sys: string, messages: unknown[], tools = true) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "", "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: MODEL, max_tokens: 900, system: [{ type: "text", text: sys, cache_control: { type: "ephemeral" } }], messages, ...(tools ? { tools: TOOLS } : {}) }),
    signal: AbortSignal.timeout(50_000),
  });
  if (!r.ok) throw new Error(`model ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j = await r.json(), u = j.usage ?? {};
  const cost = ((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) * 1.25 + (u.cache_read_input_tokens ?? 0) * 0.1) * RATE_IN + (u.output_tokens ?? 0) * RATE_OUT;
  return { j, cost };
}

async function converse(db: SupabaseClient, owner: string, userText: string, channel: string) {
  const [id, ctx, nd] = await Promise.all([identity(), context(db, owner),
    db.from("arthur_nudges").select("key").eq("owner", owner).eq("silenced", false).gte("last_at", new Date(Date.now() - 2 * 86400000).toISOString())]);
  const sys = `${id}\n\n## 你記得的事\n${ctx.memText || "（目前還沒有記憶）"}\n\n## 今天的狀況\n${ctx.situ}\n${RULES}`;
  const merged: { role: string; content: unknown }[] = [];
  for (const m of [...ctx.history, { role: "user", content: userText }]) {
    if (!merged.length && m.role !== "user") continue;
    const last = merged[merged.length - 1];
    if (last && last.role === m.role && typeof last.content === "string") last.content += "\n" + m.content; else merged.push({ ...m });
  }
  const lastNudge = (nd.data ?? []).map((x) => x.key as string);
  let cost = 0, text = "";
  for (let step = 0; step < 6; step++) {
    const { j, cost: c } = await callModel(sys, merged);
    cost += c;
    const blocks = (j.content ?? []) as { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }[];
    const t = blocks.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    if (t) text = t;
    const calls = blocks.filter((b) => b.type === "tool_use");
    if (j.stop_reason !== "tool_use" || !calls.length) break;
    merged.push({ role: "assistant", content: blocks });
    const results = [];
    for (const call of calls) results.push({ type: "tool_result", tool_use_id: call.id, content: await useTool(db, owner, call.name!, call.input ?? {}, channel, { lastNudge }) });
    merged.push({ role: "user", content: results });
  }
  const reply = text || "是，先生。";
  await db.from("arthur_chat").insert([{ owner, role: "user", content: userText, channel }, { owner, role: "assistant", content: reply, channel }]);
  return { reply, cost };
}

async function charge(db: SupabaseClient, owner: string, cost: number, channel: string, what: string) {
  const { data } = await db.from("arthur_brain").select("spent_usd").eq("owner", owner).maybeSingle();
  await db.from("arthur_brain").update({ spent_usd: Number(data?.spent_usd ?? 0) + cost }).eq("owner", owner);
  await db.from("arthur_actions").insert({ owner, channel, action: what, detail: { cost_usd: Math.round(cost * 10000) / 10000, model: MODEL }, confirmed: true, result: "完成" });
}
type Brain = { owner: string; enabled: boolean; month: string; spent_usd: number; cap_usd: number; dm_channel: string | null; last_msg_id: string | null };
async function ready(db: SupabaseClient, b: Brain) {
  const month = taipei().toISOString().slice(0, 7);
  if (b.month !== month) { b.month = month; b.spent_usd = 0; await db.from("arthur_brain").update({ month, spent_usd: 0 }).eq("owner", b.owner); }
  if (!b.enabled) return "disabled";
  if (Number(b.spent_usd) >= Number(b.cap_usd)) return "cap";
  return "ok";
}

async function poll(db: SupabaseClient) {
  const { data: rows } = await db.from("arthur_brain").select("*");
  const { data: links } = await db.from("arthur_discord").select("owner, discord_user_id").not("discord_user_id", "is", null);
  const out: Record<string, unknown>[] = [];
  for (const b of (rows ?? []) as Brain[]) {
    const link = (links ?? []).find((l) => l.owner === b.owner);
    if (!link) continue;
    const st = await ready(db, b);
    if (st === "disabled") { out.push({ result: "disabled" }); continue; }
    const ch = await dmChannel(db, b.owner, link.discord_user_id, b.dm_channel);
    if (!ch) { out.push({ result: "no dm" }); continue; }
    const r = await fetch(`https://discord.com/api/v10/channels/${ch}/messages?${b.last_msg_id ? `after=${b.last_msg_id}&limit=20` : "limit=1"}`, { headers: H() });
    if (!r.ok) { out.push({ result: `read ${r.status}` }); continue; }
    const msgs = (await r.json()) as { id: string; content: string; author: { id: string } }[];
    if (!msgs.length) { out.push({ result: "no new" }); continue; }
    const newest = msgs.map((m) => m.id).reduce((a, c) => (big(c) > big(a) ? c : a));
    await db.from("arthur_brain").update({ last_msg_id: newest, updated_at: new Date().toISOString() }).eq("owner", b.owner);
    if (!b.last_msg_id) { out.push({ result: "baseline set" }); continue; }
    const mine = msgs.filter((m) => m.author?.id === link.discord_user_id && m.content?.trim()).sort((a, c) => (big(a.id) < big(c.id) ? -1 : 1));
    if (!mine.length) { out.push({ result: "no user msg" }); continue; }
    if (st === "cap") { await send(ch, "先生，這個月替亞瑟設的對話額度已經用完，我先暫停回話。想提高上限的話，跟 Claude 說一聲即可。"); continue; }
    fetch(`https://discord.com/api/v10/channels/${ch}/typing`, { method: "POST", headers: H() }).catch(() => {});
    try {
      const { reply, cost } = await converse(db, b.owner, mine.map((m) => m.content.trim()).join("\n"), "Discord");
      await send(ch, reply); await charge(db, b.owner, cost, "Discord", "回覆對話");
      out.push({ result: "replied", cost });
    } catch (e) {
      console.error("brain", e); await send(ch, "先生，亞瑟剛才想事情時出了點差錯，請稍後再說一次。");
      out.push({ result: `error ${String(e).slice(0, 120)}` });
    }
  }
  return out;
}

// ---------- 眼睛 ----------
async function watch(db: SupabaseClient, dryRun = false) {
  const now = taipei(), today = ymd(now), h = now.getUTCHours() + now.getUTCMinutes() / 60;
  if (!dryRun && (h < 8 || h >= 23.5)) return [{ result: "quiet hours" }];
  const { data: rows } = await db.from("arthur_brain").select("*");
  const { data: links } = await db.from("arthur_discord").select("owner, discord_user_id").not("discord_user_id", "is", null);
  const out: Record<string, unknown>[] = [];
  for (const b of (rows ?? []) as Brain[]) {
    const link = (links ?? []).find((l) => l.owner === b.owner);
    if (!link || (await ready(db, b)) !== "ok") { out.push({ result: "not ready" }); continue; }
    const [st, svc, nd, late] = await Promise.all([
      loadState(db, b.owner),
      db.from("arthur_svc").select("items").eq("owner", b.owner).maybeSingle(),
      db.from("arthur_nudges").select("*").eq("owner", b.owner),
      db.from("arthur_chat").select("at").eq("owner", b.owner).eq("role", "user").gte("at", new Date(Date.now() - 3 * 86400000).toISOString()),
    ]);
    const seen = new Map((nd.data ?? []).map((x) => [x.key as string, x]));
    const facts: { key: string; text: string }[] = [];
    for (const t of live(st, "todos").filter((x) => !x.done && x.due && String(x.due) < today)) facts.push({ key: `todo:${t.id}`, text: `待辦「${t.title}」已逾期（${t.due}）` });
    for (const x of ((svc.data?.items ?? []) as { kind: string; n: number; name: string; when: string; what: string }[])) {
      if (x.kind === "renew" && x.n <= 7) facts.push({ key: `renew:${x.name}:${x.what}`, text: `${x.name} 的產險（${x.what}）${x.when}` });
      if (x.kind === "check" && x.n <= 0) facts.push({ key: `check:${x.name}`, text: `${x.name} 的年度保單健診${x.when}` });
    }
    const tomorrow = ymd(new Date(now.getTime() + 86400000));
    for (const m of (await macro()).filter((x) => x.date === tomorrow || (x.date === today && Date.parse(x.iso) > Date.now()))) facts.push({ key: `macro:${m.iso}`, text: `${m.date === today ? "今天" : "明天"} ${m.time} 公布 ${m.title}` });
    const nights = new Set((late.data ?? []).map((x) => { const t = taipei(new Date(x.at)); return t.getUTCHours() < 4 ? ymd(t) : null; }).filter(Boolean));
    if (nights.size >= 3) facts.push({ key: `late:${today}`, text: "主人連續三天凌晨還在找亞瑟說話" });
    const fresh = facts.filter((f) => { const s = seen.get(f.key); return !s || (!s.silenced && s.times < 2 && Date.now() - Date.parse(s.last_at) > 36 * 3600_000); });
    if (!fresh.length) { out.push({ result: "nothing" }); continue; }
    if (dryRun) { out.push({ would_nudge: fresh.map((f) => f.text) }); continue; }
    const id = await identity();
    const sys = `${id}\n${RULES}\n\n## 現在的任務（系統）\n你要主動傳一則私訊提醒葉里克先生下列事情。像管家順口提一句：一則訊息、最多四行、不說教；「連續凌晨」這類關心只能輕輕帶過一句。不要用問句收尾連問好幾件事。`;
    const { j, cost } = await callModel(sys, [{ role: "user", content: `需要提醒的事：\n${fresh.map((f) => `- ${f.text}`).join("\n")}` }], false);
    const text = ((j.content ?? []) as { text?: string }[]).map((c) => c.text ?? "").join("").trim();
    if (!text) continue;
    const ch = await dmChannel(db, b.owner, link.discord_user_id, b.dm_channel);
    if (!ch) continue;
    await send(ch, text);
    for (const f of fresh) { const s = seen.get(f.key); await db.from("arthur_nudges").upsert({ owner: b.owner, key: f.key, times: (s?.times ?? 0) + 1, last_at: new Date().toISOString(), silenced: false }, { onConflict: "owner,key" }); }
    await db.from("arthur_chat").insert({ owner: b.owner, role: "assistant", content: text, channel: "Discord" });
    await charge(db, b.owner, cost, "Discord", `主動提醒 ${fresh.length} 件事`);
    out.push({ result: "nudged", n: fresh.length });
  }
  return out;
}

// ---------- 記性：每晚把今天對話裡主人親口說的長期事實記進記憶庫（主人 115/12/08） ----------
async function digest(db: SupabaseClient, dryRun = false) {
  const today = ymd(taipei()), since = new Date(Date.parse(`${today}T00:00:00+08:00`)).toISOString();
  const { data: rows } = await db.from("arthur_brain").select("*");
  const out: Record<string, unknown>[] = [];
  for (const b of (rows ?? []) as (Brain & { digest_on?: string | null })[]) {
    if ((await ready(db, b)) !== "ok") { out.push({ result: "not ready" }); continue; }
    if (!dryRun && b.digest_on === today) { out.push({ result: "done today" }); continue; }
    const [chat, mem] = await Promise.all([
      db.from("arthur_chat").select("role, content").eq("owner", b.owner).gte("at", since).order("at").order("id"),
      db.from("arthur_memory").select("content").eq("owner", b.owner),
    ]);
    const talk = (chat.data ?? []).filter((c) => c.role === "user").map((c) => `- ${String(c.content).slice(0, 400)}`).join("\n");
    if (!talk) { out.push({ result: "no chat" }); continue; }
    const sys = `你替私人管家整理記憶。下面是主人今天親口說的話，以及管家已經記得的事。挑出「一個月後還有用」而且「還沒記過」的事實：人、關係、偏好、習慣、目標、工作上的長期安排、重要決定。不要記：一次性的指令、今天的瑣事、你的推測、健康病況、財務帳號或號碼、別人的隱私細節。最多 5 條，每條一句話、用他的說法。只輸出 JSON：{"facts":[{"content":"…","kind":"fact|preference|person|event|principle","subject":"人或主題"}]}，沒有就回 {"facts":[]}。`;
    const { j, cost } = await callModel(sys, [{ role: "user", content: `已經記得的事：\n${(mem.data ?? []).map((m) => `- ${m.content}`).join("\n") || "（無）"}\n\n主人今天說的話：\n${talk}` }], false);
    const raw = ((j.content ?? []) as { text?: string }[]).map((c) => c.text ?? "").join("");
    let facts: { content: string; kind?: string; subject?: string }[] = [];
    try { facts = (JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)).facts ?? []).filter((f: any) => f?.content).slice(0, 5); } catch { /* 沒有 */ }
    if (dryRun) { out.push({ would_remember: facts }); continue; }
    const kinds = ["fact", "preference", "person", "event", "principle", "story"];
    if (facts.length) await db.from("arthur_memory").insert(facts.map((f) => ({ owner: b.owner, content: String(f.content).slice(0, 500), kind: kinds.includes(String(f.kind)) ? f.kind : "fact", subject: f.subject ? String(f.subject).slice(0, 40) : null, source: `${today} 對話整理`, confidence: "stated", sensitivity: "normal" })));
    await db.from("arthur_brain").update({ digest_on: today }).eq("owner", b.owner);
    await charge(db, b.owner, cost, "排程", `整理今天的對話，記下 ${facts.length} 件事`);
    out.push({ result: "remembered", n: facts.length });
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response("ok");
  const db = admin();
  const body = await req.json().catch(() => ({}));
  if (body.task === "chat") { // App／手機版：用主人自己的登入
    const auth = req.headers.get("authorization") ?? "";
    if (!auth.startsWith("Bearer ")) return json({ error: "unauthorized" }, 401);
    const { data: u } = await db.auth.getUser(auth.slice(7));
    if (!u?.user) return json({ error: "unauthorized" }, 401);
    const { data: b } = await db.from("arthur_brain").select("*").eq("owner", u.user.id).maybeSingle();
    if (!b) return json({ reply: "亞瑟還沒有為您開通。" });
    const st = await ready(db, b as Brain);
    if (st !== "ok") return json({ reply: st === "cap" ? "先生，這個月的對話額度已經用完。" : "亞瑟目前是關閉的。" });
    const text = String(body.text || "").trim().slice(0, 2000);
    if (!text) return json({ reply: "" });
    try { const { reply, cost } = await converse(db, u.user.id, text, "App"); await charge(db, u.user.id, cost, "App", "回覆對話"); return json({ reply }); }
    catch (e) { console.error(e); return json({ reply: "先生，亞瑟剛才想事情時出了點差錯，請稍後再說一次。" }); }
  }
  const tok = req.headers.get("x-cron-token");
  if (tok === null) return json({ error: "unauthorized" }, 401);
  const { data: ok } = await db.rpc("check_reminder_token", { t: tok });
  if (!ok) return json({ error: "unauthorized" }, 401);
  try {
    if ((body.task || "poll") === "poll") {
      // 近乎即時（主人 115/12/08）：排程每分鐘叫醒一次，醒來後在背景每 2.5 秒看一次私訊，看 50 秒
      const loop = async () => {
        const end = Date.now() + 50_000;
        while (Date.now() < end) {
          try { await poll(db); } catch (e) { console.error("poll", e); }
          await new Promise((r) => setTimeout(r, 2500));
        }
      };
      // deno-lint-ignore no-explicit-any
      const rt = (globalThis as any).EdgeRuntime;
      if (rt?.waitUntil && !body.once) { rt.waitUntil(loop()); return json({ poll: "looping" }); }
      return json({ poll: await poll(db) });
    }
    if (body.task === "watch") return json({ watch: await watch(db, !!body.dry_run) });
    if (body.task === "digest") return json({ digest: await digest(db, !!body.dry_run) });
    return json({ error: "unknown task" }, 400);
  } catch (e) { return json({ error: String(e) }, 500); }
});
