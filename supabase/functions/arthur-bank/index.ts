// ============================================================
// A.R.T.H.U.R. 銀行通知自動入帳（arthur-bank）
// 排程任務讀 Gmail 的銀行通知信，整理成事件後 POST 到這裡（header x-cron-token）：
//   body { events: [{ msg_id, bank, kind, amount, currency, date, counterparty, summary }] }
//   bank：富邦／國泰／永豐／連線／其他
//   kind：card_payment 繳信用卡款｜loan_payment 繳貸款｜transfer_self 轉給自己｜transfer_out 轉給別人
//         deposit 別人轉入｜card_spend 刷卡消費｜alert 逾期、扣款失敗等警示｜ignore 登入、驗證碼、廣告
// 自動處理（寫進儀表板金流 jarvis_state.data.ledger，與儀表板同樣用 id＋u 合併）：
//   ・繳卡費、繳貸款：找名稱含銀行名＋「卡」或「貸／循環」的負債，剛好一筆才記還款（pays）並扣金額；
//     同一天同金額已經手動記過就略過；找不到或不只一筆 → 待確認
//   ・別人轉入：記一筆進帳（income，備註標「自動」）
//   ・警示：照原文列進摘要
//   ・轉給自己、刷卡、其他：只留紀錄，不動金流
// 同一封信（msg_id）只處理一次。有自動記帳、待確認或警示時私訊 Discord 一則摘要（不通才發 LINE）。
// body {dry_run:true}：只回報會怎麼處理，不寫入。
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const MAIN = "0d71bf91-b41e-4410-ad1e-cf973cd15e0a";
const KINDS = ["card_payment", "loan_payment", "transfer_self", "transfer_out", "deposit", "card_spend", "alert", "ignore"];
const BANKS = ["富邦", "國泰", "永豐", "連線"];
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
const money = (n: number) => Math.round(n).toLocaleString("en-US");
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const md = (iso: string) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;

type Ev = { msg_id: string; bank: string; kind: string; amount: number | null; currency: string; date: string; counterparty: string; summary: string };
type Item = { id: string; kind: string; name: string; amount: number; cur?: string; pays?: { date: string; amount: number; src?: string }[]; u?: number };

export function clean(e: Record<string, unknown>, today: string): Ev | null {
  const msg_id = String(e.msg_id ?? "").trim();
  const kind = String(e.kind ?? "");
  if (!/^[0-9a-f]{8,32}$/i.test(msg_id) || !KINDS.includes(kind)) return null;
  const amount = Number(String(e.amount ?? "").replace(/[^\d.]/g, ""));
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(e.date)) ? String(e.date) : today;
  const bank = BANKS.find((b) => String(e.bank ?? "").includes(b)) ?? "其他";
  return { msg_id, kind, bank, date, amount: amount > 0 ? amount : null, currency: String(e.currency || "TWD").toUpperCase().slice(0, 3),
    counterparty: String(e.counterparty ?? "").slice(0, 60), summary: String(e.summary ?? "").slice(0, 200) };
}

// 繳卡費／繳貸款要對到哪一筆負債
export function matchDebt(items: Item[], ev: Ev): Item[] {
  const re = ev.kind === "card_payment" ? /卡/ : /貸|循環/;
  const hits = items.filter((i) => i.kind === "debt" && i.name.includes(ev.bank) && re.test(i.name));
  if (hits.length < 2 || ev.kind !== "loan_payment") return hits;
  // 同一家銀行有好幾筆貸款：用信裡的產品名分辨（連線銀行「彈性付」＝循環額度，「分期信貸」＝信貸）
  const text = `${ev.summary} ${ev.counterparty}`;
  const hint = /彈性付|循環/.test(text) ? /循環/ : /分期|信貸/.test(text) ? /信貸|分期/ : null;
  const narrowed = hint ? hits.filter((i) => hint.test(i.name)) : hits;
  return narrowed.length ? narrowed : hits;
}

// Discord 私訊主人（主人 115/12/03：亞瑟發到 LINE 的全部改發 DC），不通才退回 LINE
async function dmOwner(db: any, owner: string, text: string): Promise<boolean> {
  const bot = Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
  const { data: d } = await db.from("arthur_discord").select("discord_user_id").eq("owner", owner).maybeSingle();
  if (!bot || !d?.discord_user_id) return false;
  const H = { Authorization: `Bot ${bot}`, "Content-Type": "application/json" };
  const dm = await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: H, body: JSON.stringify({ recipient_id: d.discord_user_id }) });
  if (!dm.ok) return false;
  const ch = (await dm.json()).id;
  for (let i = 0; i < text.length; i += 1900) {
    const r = await fetch(`https://discord.com/api/v10/channels/${ch}/messages`, { method: "POST", headers: H, body: JSON.stringify({ content: text.slice(i, i + 1900) }) });
    if (!r.ok) return false;
  }
  return true;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const dry = body.dry_run === true;
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const evs = (Array.isArray(body.events) ? body.events : []).slice(0, 50).map((e: Record<string, unknown>) => clean(e, today)).filter(Boolean) as Ev[];
  if (!evs.length) return json({ ok: true, processed: 0 });

  // 已處理過的信略過
  const { data: seen } = await db.from("arthur_bank_events").select("msg_id").in("msg_id", evs.map((e) => e.msg_id));
  const done = new Set((seen ?? []).map((r: { msg_id: string }) => r.msg_id));
  const fresh = evs.filter((e) => !done.has(e.msg_id));
  if (!fresh.length) return json({ ok: true, processed: 0, skipped: evs.length });

  const { data: st, error } = await db.from("jarvis_state").select("data").eq("owner", MAIN).maybeSingle();
  if (error) return json({ error: error.message }, 500);
  const data = (st?.data ?? {}) as Record<string, any>;
  const L = data.ledger ?? { items: [], fixed: [], income: [], accounts: [] };
  L.items ??= []; L.income ??= [];
  let changed = false;
  const lines: string[] = [], rows: Record<string, unknown>[] = [];

  for (const ev of fresh) {
    let status = "logged", target: string | null = null;
    const amt = ev.amount ?? 0, cur = ev.currency === "TWD" ? "" : `${ev.currency} `;
    if ((ev.kind === "card_payment" || ev.kind === "loan_payment") && amt > 0) {
      const what = ev.kind === "card_payment" ? "信用卡款" : "貸款";
      const hits = matchDebt(L.items, ev);
      if (hits.length === 1) {
        const d = hits[0];
        target = d.name;
        const pays = d.pays ?? [];
        if (pays.some((p) => p.src === ev.msg_id || (p.date === ev.date && Math.abs(p.amount - amt) < 1))) status = "dup";
        else if (amt > d.amount + 1) {
          // 繳的比帳上剩的多：多半是新帳單還沒登打，帳面已過時，不自動扣
          status = "pending";
          lines.push(`❓ ${md(ev.date)} 繳${ev.bank}${what} ${money(amt)}，比「${d.name}」帳上剩的 ${money(d.amount)} 還多（可能是新帳單還沒登打），請到儀表板更新`);
        } else {
          const paid = Math.min(amt, d.amount);   // 差 1 元以內的尾數
          d.amount = Math.round((d.amount - paid) * 100) / 100;
          d.pays = [...pays, { date: ev.date, amount: paid, src: ev.msg_id }];
          d.u = Date.now();
          changed = true; status = "applied";
          lines.push(`✅ ${md(ev.date)} 繳${ev.bank}${what} ${money(paid)}，已記在「${d.name}」（剩 ${money(d.amount)}）`);
        }
      } else {
        status = "pending";
        lines.push(`❓ ${md(ev.date)} 繳${ev.bank}${what} ${money(amt)}：${hits.length ? `「${hits.map((h) => h.name).join("」「")}」不只一筆` : "儀表板找不到對應的負債"}，請到儀表板「還款」手動登打`);
      }
    } else if (ev.kind === "deposit" && amt > 0) {
      if ((L.income as { src?: string }[]).some((x) => x.src === ev.msg_id)) status = "dup";
      else {
        const twd = ev.currency === "TWD";
        if (twd) {
          L.income.push({ id: uid(), date: ev.date, amount: amt, note: `自動：${ev.bank}${ev.counterparty ? `・${ev.counterparty}` : ""}`, src: ev.msg_id, u: Date.now() });
          changed = true; status = "applied"; target = "進帳";
          lines.push(`💰 ${md(ev.date)} ${ev.bank}入帳 ${money(amt)}${ev.counterparty ? `（${ev.counterparty}）` : ""}，已算進本月收入`);
        } else {
          status = "pending";
          lines.push(`❓ ${md(ev.date)} ${ev.bank}外幣入帳 ${cur}${money(amt)}：沒有自動換算，需要的話請手動登打`);
        }
      }
    } else if (ev.kind === "alert") {
      status = "alert";
      lines.unshift(`⚠️ ${ev.bank}：${ev.summary || "有一則警示通知"}`);
    }
    rows.push({ ...ev, occurred_on: ev.date, owner: MAIN, status, target, date: undefined });
  }

  if (dry) return json({ ok: true, dry_run: true, events: rows, lines });

  if (changed) {
    data.ledger = L;
    const { error: e2 } = await db.from("jarvis_state").update({ data, updated_at: new Date().toISOString() }).eq("owner", MAIN);
    if (e2) return json({ error: e2.message }, 500);         // 沒寫進金流就不記處理過，下次重試
  }
  const { error: e3 } = await db.from("arthur_bank_events").insert(rows.map(({ date: _d, ...r }) => r));
  if (e3) return json({ error: e3.message, ledger_saved: changed }, 500);

  let pushed = "nothing to push";
  if (lines.length && await dmOwner(db, MAIN, `先生，銀行通知幫您整理好了：\n\n${lines.join("\n")}\n\n自動記的帳若有誤，到儀表板金流刪除或修改即可。`)) pushed = "discord";
  else if (lines.length) {
    const { data: link } = await db.from("jarvis_line_links").select("line_user_id").eq("owner", MAIN).maybeSingle();
    if (link) {
      const text = `先生，銀行通知幫您整理好了：\n\n${lines.join("\n")}\n\n自動記的帳若有誤，到儀表板金流刪除或修改即可。`;
      const r = await fetch("https://api.line.me/v2/bot/message/push", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("JARVIS_LINE_CHANNEL_ACCESS_TOKEN")}` },
        body: JSON.stringify({ to: link.line_user_id, messages: [{ type: "text", text: text.slice(0, 4900) }] }),
      });
      pushed = r.ok ? "sent" : `LINE ${r.status}`;
    }
  }
  return json({ ok: true, processed: rows.length, applied: rows.filter((r) => r.status === "applied").length, pushed,
    statuses: rows.map((r) => ({ msg_id: r.msg_id, kind: r.kind, status: r.status, target: r.target })) });
});
