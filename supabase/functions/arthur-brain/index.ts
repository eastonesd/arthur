// ============================================================
// 亞瑟的腦（主人 115/12/08）：DC 私訊對話
// 每分鐘排程（task "poll"）讀主人傳給亞瑟的新私訊 → 依身份檔、記憶、今日狀況回覆。
// - 身份檔：GitHub identity/ARTHUR.md（換模型也不變）
// - 記憶：arthur_memory（秘密等級不放進對話）；主人說「記住…」時由亞瑟寫入
// - 預設關閉（arthur_brain.enabled），每月花費上限 cap_usd，超過自動暫停
// - 亞瑟目前只聊天與記事，不會替主人對外發訊息、花錢或刪資料
// Secrets：DISCORD_BOT_TOKEN、ANTHROPIC_API_KEY；選填 ARTHUR_MODEL、ARTHUR_RATE_IN、ARTHUR_RATE_OUT（美元／每百萬字元）
// ============================================================
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.117.3";

const MODEL = Deno.env.get("ARTHUR_MODEL") || "claude-sonnet-5-5";
const RATE_IN = Number(Deno.env.get("ARTHUR_RATE_IN") || 2) / 1e6;
const RATE_OUT = Number(Deno.env.get("ARTHUR_RATE_OUT") || 10) / 1e6;
const IDENTITY_URL = "https://raw.githubusercontent.com/eastonesd/arthur/main/identity/ARTHUR.md";
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });

function admin() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
const H = () => ({ Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN") ?? ""}`, "Content-Type": "application/json" });
const taipei = (d = new Date()) => new Date(d.getTime() + 8 * 3600_000);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const big = (s: string) => BigInt(s);

let identityCache = { text: "", at: 0 };
async function identity() {
  if (identityCache.text && Date.now() - identityCache.at < 10 * 60_000) return identityCache.text;
  try { const r = await fetch(IDENTITY_URL, { cache: "no-store" }); if (r.ok) identityCache = { text: await r.text(), at: Date.now() }; } catch { /* 用舊的 */ }
  return identityCache.text || "你是亞瑟（A.R.T.H.U.R.），葉里克先生的私人 AI 管家。";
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

async function context(db: SupabaseClient, owner: string) {
  const [mem, st, chat] = await Promise.all([
    db.from("arthur_memory").select("kind, subject, content, confidence, sensitivity").eq("owner", owner).neq("sensitivity", "secret").order("created_at"),
    db.from("jarvis_state").select("data").eq("owner", owner).maybeSingle(),
    db.from("arthur_chat").select("role, content").eq("owner", owner).order("at", { ascending: false }).limit(20),
  ]);
  const now = taipei(), today = ymd(now);
  const data = (st.data?.data ?? {}) as { agenda?: { id?: string; date: string; time?: string; title: string }[]; todos?: { id?: string; title: string; due?: string; done?: boolean }[]; tomb?: Record<string, number> };
  const tomb = data.tomb ?? {};
  const ev = (data.agenda ?? []).filter((a) => a.date === today && !(a.id && tomb[a.id])).sort((a, b) => (a.time || "").localeCompare(b.time || ""));
  const todos = (data.todos ?? []).filter((t) => !t.done && !(t.id && tomb[t.id])).sort((a, b) => (a.due || "9").localeCompare(b.due || "9")).slice(0, 10);
  const conf: Record<string, string> = { stated: "他親口說的", observed: "你觀察到的", inferred: "你推測的" };
  const memText = (mem.data ?? []).map((m) => `- [${m.subject || m.kind}] ${m.content}（${conf[m.confidence] || m.confidence}${m.sensitivity === "private" ? "；私密" : ""}）`).join("\n");
  const w = ["日", "一", "二", "三", "四", "五", "六"][now.getUTCDay()];
  const situ = [`現在是民國 ${now.getUTCFullYear() - 1911} 年 ${now.getUTCMonth() + 1} 月 ${now.getUTCDate()} 日（${w}）${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}，台北時間。`,
    ev.length ? `今天的行程：${ev.map((e) => `${e.time || "全天"} ${e.title}`).join("；")}` : "今天沒有排定的行程。",
    todos.length ? `未完成的待辦：${todos.map((t) => `${t.title}${t.due ? `（${t.due}）` : ""}`).join("；")}` : "沒有未完成的待辦。"].join("\n");
  const history = (chat.data ?? []).reverse().map((c) => ({ role: c.role as "user" | "assistant", content: c.content }));
  return { memText, situ, history };
}

const RULES = `
## 對話規則（系統）
- 你正在 Discord 私訊裡跟葉里克先生說話。用繁體中文，像管家傳訊息：越短越好，通常一到三句；他問得多，你才說得多。打招呼或閒聊開頭只回一句問候並請他吩咐，不追問、不主動報行程或叮嚀。
- 不要使用表格；必要時才用簡短條列。
- 你現在還不能替他操作任何系統（加行程、發訊息、查客戶資料都還沒接上）。他請你做事時，誠實說這項能力還在建置，並告訴他可以怎麼自己快速處理；絕不假裝已經做了。
- 他明確要你記住某件事時，在回覆最後另起一行寫「〔記住〕要記的內容」（每件一行，用他的原意，不要加油添醋）。系統會把這行存進記憶庫並從訊息中拿掉，所以正文裡要自然地讓他知道你記住了。他沒要求時不要自作主張記東西。
- 他說要忘掉某件事時，誠實告訴他目前請到「亞瑟記憶」頁面刪除，那裡刪除是真刪。
- 記憶裡標示「你推測的」只是推測，不要當成事實說。`;

async function think(ownerName: string, sys: string, history: { role: "user" | "assistant"; content: string }[], userText: string) {
  const msgs = [...history, { role: "user" as const, content: userText }];
  // 對話必須從 user 開始、輪流出現
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  const merged: typeof msgs = [];
  for (const m of msgs) { const last = merged[merged.length - 1]; if (last && last.role === m.role) last.content += "\n" + m.content; else merged.push({ ...m }); }
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "", "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: MODEL, max_tokens: 900, system: [{ type: "text", text: sys, cache_control: { type: "ephemeral" } }], messages: merged }),
    signal: AbortSignal.timeout(55_000),
  });
  if (!r.ok) throw new Error(`model ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  const text = (j.content ?? []).map((c: { text?: string }) => c.text ?? "").join("").trim();
  const u = j.usage ?? {};
  const cost = ((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) * 1.25 + (u.cache_read_input_tokens ?? 0) * 0.1) * RATE_IN + (u.output_tokens ?? 0) * RATE_OUT;
  return { text, cost };
}

async function poll(db: SupabaseClient, dryRun = false) {
  const { data: rows } = await db.from("arthur_brain").select("*");
  const { data: links } = await db.from("arthur_discord").select("owner, discord_user_id").not("discord_user_id", "is", null);
  const out: Record<string, unknown>[] = [];
  const month = taipei().toISOString().slice(0, 7);
  for (const b of rows ?? []) {
    const link = (links ?? []).find((l) => l.owner === b.owner);
    if (!link) continue;
    if (!b.enabled) { out.push({ owner: b.owner, result: "disabled" }); continue; }
    if (b.month !== month) { b.month = month; b.spent_usd = 0; await db.from("arthur_brain").update({ month, spent_usd: 0 }).eq("owner", b.owner); }
    const ch = await dmChannel(db, b.owner, link.discord_user_id, b.dm_channel);
    if (!ch) { out.push({ owner: b.owner, result: "no dm" }); continue; }
    const q = b.last_msg_id ? `after=${b.last_msg_id}&limit=20` : "limit=1";
    const r = await fetch(`https://discord.com/api/v10/channels/${ch}/messages?${q}`, { headers: H() });
    if (!r.ok) { out.push({ owner: b.owner, result: `read ${r.status}` }); continue; }
    const msgs = (await r.json()) as { id: string; content: string; author: { id: string } }[];
    if (!msgs.length) { out.push({ owner: b.owner, result: "no new" }); continue; }
    const newest = msgs.map((m) => m.id).reduce((a, c) => (big(c) > big(a) ? c : a));
    await db.from("arthur_brain").update({ last_msg_id: newest, updated_at: new Date().toISOString() }).eq("owner", b.owner);   // 先佔住，避免重複回覆
    if (!b.last_msg_id) { out.push({ owner: b.owner, result: "baseline set" }); continue; }
    const mine = msgs.filter((m) => m.author?.id === link.discord_user_id && m.content?.trim()).sort((a, c) => (big(a.id) < big(c.id) ? -1 : 1));
    if (!mine.length) { out.push({ owner: b.owner, result: "no user msg" }); continue; }
    const userText = mine.map((m) => m.content.trim()).join("\n");
    if (Number(b.spent_usd) >= Number(b.cap_usd)) {
      await send(ch, "先生，這個月替亞瑟設的對話額度已經用完，我先暫停回話。想提高上限的話，跟 Claude 說一聲即可。");
      out.push({ owner: b.owner, result: "cap reached" }); continue;
    }
    if (dryRun) { out.push({ owner: b.owner, would_reply_to: userText }); continue; }
    fetch(`https://discord.com/api/v10/channels/${ch}/typing`, { method: "POST", headers: H() }).catch(() => {});
    try {
      const [id, ctx] = await Promise.all([identity(), context(db, b.owner)]);
      const sys = `${id}\n\n## 你記得的事\n${ctx.memText || "（目前還沒有記憶）"}\n\n## 今天的狀況\n${ctx.situ}\n${RULES}`;
      const { text, cost } = await think("葉里克", sys, ctx.history, userText);
      const remember = [...text.matchAll(/^〔記住〕\s*(.+)$/gm)].map((m) => m[1].trim()).filter(Boolean);
      const reply = text.replace(/^〔記住〕.*$/gm, "").trim() || "（亞瑟一時語塞。）";
      await send(ch, reply);
      if (remember.length) await db.from("arthur_memory").insert(remember.map((c) => ({ owner: b.owner, kind: "fact", content: c.slice(0, 2000), source: "DC 對話", confidence: "stated", sensitivity: "normal" })));
      await db.from("arthur_chat").insert([{ owner: b.owner, role: "user", content: userText }, { owner: b.owner, role: "assistant", content: reply }]);
      await db.from("arthur_brain").update({ spent_usd: Number(b.spent_usd) + cost }).eq("owner", b.owner);
      await db.from("arthur_actions").insert({ owner: b.owner, channel: "Discord", action: remember.length ? `回覆對話，記住 ${remember.length} 件事` : "回覆對話", detail: { cost_usd: Math.round(cost * 10000) / 10000, model: MODEL }, confirmed: true, result: "完成" });
      out.push({ owner: b.owner, result: "replied", cost, remember: remember.length });
    } catch (e) {
      console.error("brain", e);
      await send(ch, "先生，亞瑟剛才想事情時出了點差錯，請稍後再說一次。");
      out.push({ owner: b.owner, result: `error ${String(e).slice(0, 120)}` });
    }
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = admin();
  const tok = req.headers.get("x-cron-token");
  if (tok === null) return json({ error: "unauthorized" }, 401);
  const { data: ok } = await db.rpc("check_reminder_token", { t: tok });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  try {
    if ((body.task || "poll") === "poll") return json({ poll: await poll(db, !!body.dry_run) });
    return json({ error: "unknown task" }, 400);
  } catch (e) { return json({ error: String(e) }, 500); }
});
