// ============================================================
// A.R.T.H.U.R. 排程推播（函式名稱沿用 jarvis-line，排程網址不用改）
// 主人 115/12/03：亞瑟與 LINE 的連結全部移除（LINE 推播是隱形成本），一律改用 Discord 私訊。
//
// 1. 排程（帶 x-cron-token，body {task}），私訊主人 Discord：
//    morning  每天 08:00 早安簡報（有壽星時直接附上生日祝福稿）
//    tick     每 5 分鐘，行程開始前半小時提醒＋生活提醒（Discord 私訊）
//    evening  每天 21:00 今日／逾期待辦追蹤（附「✓ 完成」按鈕，由 arthur-discord 處理 done:<id>）
//    goal     每月 15 日 09:00 收入目標進度
//    （tick 也會檢查美國重要數據：公布後把實際數字私訊主人，見 macroResult.ts；task "macro" 可單獨試跑）
//    body {dry_run:true} 只回報內容，不發送、不記錄
// 2. 儀表板：GET ?vapid 取得手機推播公鑰；登入使用者 POST 傳測試通知
//
// Secrets：DISCORD_BOT_TOKEN；ANTHROPIC_API_KEY（選填，用來寫生日祝福；沒有就用範本）
// ============================================================
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.117.3";
import webpush from "npm:web-push@3.6.7";
import {
  type JarvisData, type Person, eventReminderText, eveningTodos,
  type HubStatus, fallbackGreeting, goalProgress, morningBrief, routinesDue, taipeiNow, upcomingEvents,
} from "./brief.ts";
import { MACRO } from "./macro.ts";
import { macroGiveUp, macroResult } from "./macroResult.ts";

function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
const json = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

// ---------- Discord 私訊 ----------
async function dcDm(db: SupabaseClient, owner: string, contents: string[], components: unknown[] = []) {
  const bot = Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
  const { data: d } = await db.from("arthur_discord").select("discord_user_id").eq("owner", owner).maybeSingle();
  if (!bot || !d?.discord_user_id) return { ok: false, text: "no discord" };
  const H = { Authorization: `Bot ${bot}`, "Content-Type": "application/json" };
  const dm = await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: H, body: JSON.stringify({ recipient_id: d.discord_user_id }) });
  if (!dm.ok) return { ok: false, text: `open dm ${dm.status}` };
  const ch = (await dm.json()).id;
  const parts: string[] = [];
  for (const c of contents) for (let i = 0; i < c.length; i += 1900) parts.push(c.slice(i, i + 1900));
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const r = await fetch(`https://discord.com/api/v10/channels/${ch}/messages`, { method: "POST", headers: H,
      body: JSON.stringify({ content: parts[i], ...(last && components.length ? { components } : {}) }) });
    if (!r.ok) return { ok: false, text: `${r.status} ${(await r.text()).slice(0, 200)}` };
  }
  return { ok: true, text: "" };
}
const dcButtons = (todos: { id: string; title: string }[]) => {
  const b = todos.slice(0, 20).map((t, i) => ({ type: 2, style: 2, custom_id: `done:${t.id}`, label: `✓ ${i + 1}. ${t.title}`.slice(0, 80) }));
  const rows = [];
  for (let i = 0; i < b.length; i += 5) rows.push({ type: 1, components: b.slice(i, i + 5) });
  return rows;
};

// 讀某位使用者的 A.R.T.H.U.R. 資料 + 東石系統客戶 + 專案狀態
async function loadOwner(db: SupabaseClient, owner: string) {
  const [st, cl, hb] = await Promise.all([
    db.from("jarvis_state").select("data").eq("owner", owner).maybeSingle(),
    db.from("clients").select("name:data->>name, birthday:data->>birthday").eq("owner", owner),
    db.from("arthur_hub").select("status").eq("owner", owner).maybeSingle(),
  ]);
  const hub = (hb.data?.status ?? null) as HubStatus | null;
  const data = (st.data?.data ?? {}) as JarvisData;
  // 行程改由「日日」共用行事曆提供（主人 115/12/08）：東逵看自己的、兩人的、以萍要接送的；以萍看自己的和兩人的
  const { data: mem } = await db.from("cal_members").select("code").eq("user_id", owner).maybeSingle();
  if (mem) {
    const from = new Date(Date.now() + 8 * 3600_000 - 86400_000).toISOString().slice(0, 10), to = new Date(Date.now() + 8 * 3600_000 + 14 * 86400_000).toISOString().slice(0, 10);
    const { data: ev } = await db.from("cal_events").select("id, who, title, day, start_time, end_time, place, needs_ride").eq("calendar", "home").gte("day", from).lte("day", to);
    const old = (data.agenda ?? []) as { date: string; time?: string; title: string; where?: string }[];
    const cal = (ev ?? []).filter((e) => mem.code === "ping" ? e.who !== "dong" : e.who !== "ping" || e.needs_ride)
      .map((e) => ({ id: e.id, date: e.day, time: e.start_time ? String(e.start_time).slice(0, 5) : "", title: (mem.code === "dong" && e.who === "ping" ? "接以萍・" : "") + e.title, where: e.place || "" }));
    // 以萍要接送的：結束時間也提醒（去接她）
    if (mem.code === "dong") for (const e of ev ?? []) if (e.who === "ping" && e.needs_ride && e.end_time)
      cal.push({ id: `${e.id}-end`, date: e.day, time: String(e.end_time).slice(0, 5), title: `接以萍・${e.title}結束`, where: e.place || "" });
    // 舊行事曆（Discord /agenda）新加、日日裡沒有的，照樣提醒
    const key = new Set(cal.map((c) => `${c.date}|${c.time}`));
    data.agenda = [...cal, ...(mem.code === "dong" ? old.filter((o) => o.date >= from && !key.has(`${o.date}|${o.time || ""}`)) : [])];
  }
  const clients = ((cl.data ?? []) as { name: string | null; birthday: string | null }[])
    .filter((c) => c.name && c.birthday && /^\d{4}-\d{2}-\d{2}/.test(c.birthday))
    .map((c) => ({ name: c.name!.trim(), birthday: c.birthday!.slice(0, 10) }));
  return { data, clients, hub };
}

// 已推播過就不再推（同一天、同一件事）
async function claim(db: SupabaseClient, owner: string, kind: string, ref: string, day: string) {
  const { error } = await db.from("jarvis_push_log").insert({ owner, kind, ref, sent_on: day });
  return !error; // 主鍵衝突 = 已推過
}
async function unclaim(db: SupabaseClient, owner: string, kind: string, ref: string, day: string) {
  await db.from("jarvis_push_log").delete().match({ owner, kind, ref, sent_on: day });
}

// ---------- 生日祝福 ----------
// 客戶：固定公版。朋友、家人等：有 AI 金鑰就由 AI 寫，沒有就用範本。
async function writeGreetings(all: Person[]): Promise<{ name: string; text: string }[]> {
  const ai = await aiGreetings(all.filter((p) => p.group !== "客戶"));
  let k = 0;
  return all.map((p) => ({ name: p.name, text: p.group === "客戶" ? fallbackGreeting(p) : ai.find((a) => a.name === p.name)?.text ?? fallbackGreeting(p, k++) }));
}

async function aiGreetings(people: Person[]): Promise<{ name: string; text: string }[]> {
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (key && people.length) {
    try {
      const prompt = `請用繁體中文（台灣用語）幫一位保險業務員寫生日祝福訊息，每人一則，60 到 90 字，溫暖自然、不浮誇、不推銷。` +
        `語氣親切，可用一個表情符號。不要提年齡。` +
        `只回傳 JSON 陣列，格式 [{"name":"…","text":"…"}]，不要其他文字。\n名單：` +
        JSON.stringify(people.map((p) => ({ name: p.name, relation: p.group })));
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: Deno.env.get("JARVIS_MODEL") || "claude-haiku-5-5", max_tokens: 1500, messages: [{ role: "user", content: prompt }] }),
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) {
        const j = await res.json();
        const raw = (j.content ?? []).map((c: { text?: string }) => c.text ?? "").join("");
        const arr = JSON.parse(raw.slice(raw.indexOf("["), raw.lastIndexOf("]") + 1));
        if (Array.isArray(arr) && arr.length) return arr.filter((a) => a?.name && a?.text);
      } else console.error("anthropic", res.status, await res.text());
    } catch (e) { console.error("greeting AI failed", e); }
  }
  return [];
}

// ---------- 手機推播（Web Push）----------
async function vapidKeys(db: SupabaseClient) {
  const { data } = await db.from("jarvis_vapid").select("public_key, private_key").eq("id", 1).maybeSingle();
  if (data) return data;
  const k = webpush.generateVAPIDKeys();
  await db.from("jarvis_vapid").upsert({ id: 1, public_key: k.publicKey, private_key: k.privateKey }, { onConflict: "id", ignoreDuplicates: true });
  const { data: again } = await db.from("jarvis_vapid").select("public_key, private_key").eq("id", 1).single();
  return again!;
}
async function webPush(db: SupabaseClient, owner: string, payload: { title: string; body: string; tag?: string }) {
  const { data: subs } = await db.from("jarvis_push_subs").select("endpoint, p256dh, auth").eq("owner", owner);
  if (!subs?.length) return { sent: 0, failed: 0 };
  const k = await vapidKeys(db);
  // Apple 要求 subject 是真實可用的 https 網址或 mailto，否則回 403 BadJwtToken
  webpush.setVapidDetails(Deno.env.get("JARVIS_PUSH_SUBJECT") || "https://eastonesd.github.io/arthur/", k.public_key, k.private_key);
  let sent = 0, failed = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600 });
      sent++;
    } catch (e: any) {
      failed++;
      // 裝置取消訂閱或過期：刪掉這筆
      if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("jarvis_push_subs").delete().eq("endpoint", s.endpoint);
      else console.error("web push failed", e?.statusCode, e?.body);
    }
  }
  return { sent, failed };
}
async function runRoutines(db: SupabaseClient, dryRun: boolean) {
  const now = taipeiNow();
  const { data: rows } = await db.from("arthur_discord").select("owner").not("discord_user_id", "is", null);   // 依 Discord 綁定，不再依手機推播訂閱
  const owners = [...new Set((rows ?? []).map((r: { owner: string }) => r.owner))];
  const out = [];
  for (const owner of owners) {
    const { data } = await db.from("jarvis_state").select("data").eq("owner", owner).maybeSingle();
    for (const r of routinesDue((data?.data ?? {}) as JarvisData, now)) {
      const entry: Record<string, unknown> = { owner, routine: r.label };
      if (dryRun) { entry.preview = r.msg; out.push(entry); continue; }
      if (!(await claim(db, owner, "routine", `${r.time}|${r.label}`, now.date))) continue;
      entry.discord = (await dcDm(db, owner, [r.msg!])).ok;   // 只發 Discord 私訊；App 推播已關閉（主人 115/12/07，避免重複）
      out.push(entry);
    }
  }
  return out;
}

// ---------- 美國重要數據：公布後私訊實際數字（主人 115/12/05） ----------
// 公布後 3 分鐘起每 5 分鐘試一次，抓到就私訊；6 小時還抓不到就私訊一句「已公布但沒抓到」
async function runMacro(db: SupabaseClient, owner: string, day: string, dryRun: boolean) {
  const now = Date.now(), out: Record<string, unknown>[] = [];
  for (const e of MACRO) {
    const t = Date.parse(e.iso);
    if (now < t + 3 * 60_000 || now > t + 24 * 3600_000) continue;
    const { data: done } = await db.from("jarvis_push_log").select("ref").match({ owner, kind: "macro", ref: e.iso }).limit(1);
    if (done?.length) continue;
    let text = await macroResult(e);
    if (!text && now > t + 6 * 3600_000) text = macroGiveUp(e);
    if (!text) { out.push({ event: e.title, result: "not yet" }); continue; }
    if (dryRun) { out.push({ event: e.title, preview: text }); continue; }
    if (!(await claim(db, owner, "macro", e.iso, day))) continue;
    const d = await dcDm(db, owner, [text]);
    if (!d.ok) await unclaim(db, owner, "macro", e.iso, day);
    out.push({ event: e.title, result: d.ok ? "sent" : `Discord error ${d.text}` });
  }
  return out;
}

// ---------- 排程 ----------
async function runTask(db: SupabaseClient, task: string, dryRun: boolean) {
  const now = taipeiNow();
  const { data: links, error } = await db.from("arthur_discord").select("owner, discord_user_id").not("discord_user_id", "is", null);
  if (error) throw error;
  const out = [];
  for (const link of links ?? []) {
    const { data, clients, hub } = await loadOwner(db, link.owner);
    let kind = task, ref = now.date;
    let dc: { contents: string[]; components?: unknown[]; extra?: () => Promise<string[]> } | null = null;
    if (task === "morning") {
      const b = morningBrief(data, clients, now, hub);
      dc = { contents: [b.birthdays.length ? b.text.replace(/\n\n需為您準備生日祝福嗎？$/, "\n\n生日祝福稿附在下方，長按即可複製。") : b.text],
        extra: b.birthdays.length ? async () => (await writeGreetings(b.birthdays)).map((g) => `【${g.name}】\n${g.text}`) : undefined };
    } else if (task === "tick") {
      const up = upcomingEvents(data, now);
      const fresh = [];
      for (const e of up) {
        const r = `${e.time}|${e.title}`;
        if (dryRun || await claim(db, link.owner, "event", r, now.date)) fresh.push(e);
      }
      if (fresh.length) dc = { contents: [eventReminderText(fresh)] };
      kind = ""; // 已逐筆記錄
    } else if (task === "goal") {
      dc = { contents: [goalProgress(data, now).text] };
      ref = now.date.slice(0, 7);
    } else if (task === "evening") {
      const t = eveningTodos(data, now);
      if (t.length) dc = { contents: [`晚安，先生。今天還有 ${t.length} 項待辦尚未完成：\n` + t.map((x) => `・${x.title}${x.overdue ? "（已逾期）" : ""}`).join("\n") + "\n\n完成的話點下方按鈕，我會幫您打勾。"], components: dcButtons(t) };
    }
    const entry: Record<string, unknown> = { owner: link.owner, task };
    if (!dc) { entry.result = "nothing to send"; out.push(entry); continue; }
    if (dryRun) { entry.preview = dc.contents.join("\n"); out.push(entry); continue; }
    if (kind && !(await claim(db, link.owner, kind, ref, now.date))) { entry.result = "already sent"; out.push(entry); continue; }
    const d = await dcDm(db, link.owner, dc.contents, dc.components ?? []);
    if (d.ok && dc.extra) { try { const more = await dc.extra(); if (more.length) await dcDm(db, link.owner, more); } catch (e) { console.error("greetings", e); } }
    entry.result = d.ok ? "sent" : `Discord error ${d.text}`;
    if (!d.ok && kind) await unclaim(db, link.owner, kind, ref, now.date);   // 沒送出就不記，下次排程再試
    out.push(entry);
  }
  const routines = task === "tick" ? await runRoutines(db, dryRun) : [];
  const macro: unknown[] = [];
  if (task === "tick" || task === "macro") for (const link of links ?? []) macro.push(...await runMacro(db, link.owner, now.date, dryRun));
  return { today: now.date, task, dry_run: dryRun, report: out, routines, macro };
}

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const corsJson = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const db = adminClient();
  // 儀表板取得推播公鑰（公開資訊）
  if (req.method === "GET" && new URL(req.url).searchParams.has("vapid")) {
    const k = await vapidKeys(db);
    return new Response(JSON.stringify({ publicKey: k.public_key }), { headers: { ...CORS, "Content-Type": "application/json" } });
  }
  if (req.method !== "POST") return new Response("ok");

  // 排程呼叫
  const cron = req.headers.get("x-cron-token");
  if (cron !== null) {
    const { data: allowed } = await db.rpc("check_reminder_token", { t: cron });
    if (!allowed) return json({ error: "unauthorized" }, 401);
    const body = await req.json().catch(() => ({}));
    try { return json(await runTask(db, String(body.task || "morning"), !!body.dry_run)); }
    catch (e) { return json({ error: String(e) }, 500); }
  }

  // 儀表板（已登入的使用者）：傳一則測試通知到自己的裝置
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) {
    const { data: u } = await db.auth.getUser(auth.slice(7));
    if (!u?.user) return corsJson({ error: "unauthorized" }, 401);
    const r = await webPush(db, u.user.id, { title: "A.R.T.H.U.R.", body: "先生，通知已開啟。每天 12:00、17:00、23:00 我會準時提醒您。", tag: "test" });
    return corsJson(r);
  }

  return new Response("ok");
});
