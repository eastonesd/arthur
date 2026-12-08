// ============================================================
// 亞瑟的週日回顧（主人 115/12/08）
// 每週日晚上：整理這一週的行程、收入、待辦、決定，用三句話私訊主人，
// 最後問一句「這週有沒有要我記住的事？」——主人的回覆會由 arthur-brain 接手。
// 驗證：x-cron-token。Secrets：DISCORD_BOT_TOKEN、ANTHROPIC_API_KEY
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const MODEL = Deno.env.get("ARTHUR_MODEL") || "claude-sonnet-5-5";
const RATE_IN = Number(Deno.env.get("ARTHUR_RATE_IN") || 2) / 1e6;
const RATE_OUT = Number(Deno.env.get("ARTHUR_RATE_OUT") || 10) / 1e6;
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
function admin() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
const taipei = (d = new Date()) => new Date(d.getTime() + 8 * 3600_000);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
type Item = { id?: string; u?: number; [k: string]: unknown };
type State = { agenda?: Item[]; todos?: Item[]; ledger?: { income?: Item[] }; tomb?: Record<string, number> };
const live = (st: State, arr?: Item[]) => (arr ?? []).filter((x) => !(x.id && (st.tomb ?? {})[x.id as string]));

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = admin();
  const tok = req.headers.get("x-cron-token");
  if (tok === null) return json({ error: "unauthorized" }, 401);
  const { data: ok } = await db.rpc("check_reminder_token", { t: tok });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));

  const now = taipei(), today = ymd(now);
  const weekAgo = ymd(new Date(now.getTime() - 6 * 86400000)), nextWeek = ymd(new Date(now.getTime() + 7 * 86400000));
  const weekStartMs = Date.now() - 7 * 86400000;
  const month = today.slice(0, 7);
  const goal = Number(body.goal || 180000);
  const identity = await fetch("https://raw.githubusercontent.com/eastonesd/arthur/main/identity/ARTHUR.md").then((r) => r.text()).catch(() => "");
  const macroTxt = await fetch("https://raw.githubusercontent.com/eastonesd/arthur/main/macro-data.js").then((r) => r.text()).catch(() => "");
  let macro: { date: string; time: string; title: string }[] = [];
  try { macro = JSON.parse(macroTxt.slice(macroTxt.indexOf("["), macroTxt.lastIndexOf("]") + 1)); } catch { /* 沒有就算了 */ }

  const { data: brains } = await db.from("arthur_brain").select("*");
  const out: Record<string, unknown>[] = [];
  for (const b of brains ?? []) {
    if (!b.enabled || Number(b.spent_usd) >= Number(b.cap_usd) || !b.dm_channel) { out.push({ result: "not ready" }); continue; }
    const [{ data: s }, { data: dec }, { data: due }] = await Promise.all([
      db.from("jarvis_state").select("data").eq("owner", b.owner).maybeSingle(),
      db.from("arthur_decisions").select("title").eq("owner", b.owner).gte("decided_on", weekAgo),
      db.from("arthur_decisions").select("title, review_on").eq("owner", b.owner).is("outcome", null).lte("review_on", nextWeek),
    ]);
    const st = (s?.data ?? {}) as State;
    const ag = live(st, st.agenda);
    const pastWeek = ag.filter((a) => String(a.date) >= weekAgo && String(a.date) <= today);
    const comingWeek = ag.filter((a) => String(a.date) > today && String(a.date) <= nextWeek);
    const inc = live(st, st.ledger?.income);
    const weekInc = inc.filter((x) => String(x.date) >= weekAgo && String(x.date) <= today).reduce((t, x) => t + Number(x.amount || 0), 0);
    const monthInc = inc.filter((x) => String(x.date).startsWith(month)).reduce((t, x) => t + Number(x.amount || 0), 0);
    const todos = live(st, st.todos);
    const doneWeek = todos.filter((t) => t.done && Number(t.u || 0) >= weekStartMs).length;
    const open = todos.filter((t) => !t.done), overdue = open.filter((t) => t.due && String(t.due) < today);
    const macroNext = macro.filter((m) => m.date > today && m.date <= nextWeek);
    const facts = [
      `過去七天的行程：${pastWeek.length} 個${pastWeek.length ? `（${pastWeek.slice(0, 6).map((a) => a.title).join("、")}）` : ""}`,
      `這週進帳 NT$ ${weekInc.toLocaleString("en-US")}；本月累計 NT$ ${monthInc.toLocaleString("en-US")}，目標 ${goal.toLocaleString("en-US")}（${Math.round(monthInc / goal * 1000) / 10}%）`,
      `這週完成的待辦：${doneWeek} 件；還沒完成 ${open.length} 件，其中逾期 ${overdue.length} 件${overdue.length ? `（${overdue.map((t) => t.title).join("、")}）` : ""}`,
      `這週記下的決定：${(dec ?? []).length ? (dec ?? []).map((d) => d.title).join("、") : "沒有"}`,
      (due ?? []).length ? `下週該回顧的決定：${(due ?? []).map((d) => d.title).join("、")}` : "",
      `下週已排的行程：${comingWeek.length} 個${comingWeek.length ? `（${comingWeek.slice(0, 5).map((a) => `${String(a.date).slice(5)} ${a.title}`).join("、")}）` : ""}`,
      macroNext.length ? `下週的重要美國數據：${macroNext.map((m) => `${m.date.slice(5)} ${m.title}`).join("、")}` : "",
    ].filter(Boolean).join("\n");
    if (body.dry_run) { out.push({ facts }); continue; }
    const sys = `${identity}\n\n## 現在的任務（系統）\n今天是週日晚上。用繁體中文、管家的口吻，替葉里克先生做本週回顧：最多三句話，挑最重要的說（收入進度、值得肯定的事、下週要留意的一件事），不要條列、不要表格、不說教。日期用民國年或只寫月日。最後另起一行只問一句：「這週有沒有什麼要我記住的事？」`;
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "", "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 500, system: sys, messages: [{ role: "user", content: `本週資料：\n${facts}` }] }),
      signal: AbortSignal.timeout(50_000),
    });
    if (!r.ok) { out.push({ result: `model ${r.status}` }); continue; }
    const j = await r.json(), u = j.usage ?? {};
    const text = ((j.content ?? []) as { text?: string }[]).map((c) => c.text ?? "").join("").trim();
    const cost = (u.input_tokens ?? 0) * RATE_IN + (u.output_tokens ?? 0) * RATE_OUT;
    if (!text) continue;
    const d = await fetch(`https://discord.com/api/v10/channels/${b.dm_channel}/messages`, { method: "POST", headers: { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN") ?? ""}`, "Content-Type": "application/json" }, body: JSON.stringify({ content: text.slice(0, 1900) }) });
    await db.from("arthur_chat").insert({ owner: b.owner, role: "assistant", content: text, channel: "Discord" });
    await db.from("arthur_brain").update({ spent_usd: Number(b.spent_usd) + cost }).eq("owner", b.owner);
    await db.from("arthur_actions").insert({ owner: b.owner, channel: "Discord", action: "週日回顧", detail: { cost_usd: Math.round(cost * 10000) / 10000 }, confirmed: true, result: d.ok ? "完成" : `失敗 ${d.status}` });
    out.push({ result: d.ok ? "sent" : `discord ${d.status}` });
  }
  return json({ weekly: out });
});
