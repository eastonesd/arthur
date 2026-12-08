// ============================================================
// 亞瑟的自動記帳（主人 115/12/08）
// 主人 Gmail 裡的小程式（Apps Script，每小時跑一次）把「金流」標籤的新通知信送來這裡；
// 亞瑟讀懂每封信，記下日期、金額、收或支、對象、銀行，存進 arthur_tx。
// 不存帳號、卡號：只記銀行名稱，號碼一律不留。
// 驗證：x-ledger-token。通行碼由主人的 Gmail 小程式自己產生，主人親手貼進 Secret LEDGER_TOKEN（亞瑟與 Claude 都看不到）
// Secrets：LEDGER_TOKEN、ANTHROPIC_API_KEY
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
const SYS = `你是記帳助理。輸入是一封台灣銀行或信用卡寄來的通知信。請只輸出一個 JSON 物件，不要其他文字：
{"is_tx": 是否為一筆真正已發生的金錢進出（轉帳成功、入帳、撥款、扣款、刷卡消費彙整、繳款成功）true/false,
 "occurred_on": "YYYY-MM-DD"（交易日期；信裡沒有就用寄信日期）,
 "amount": 數字（新台幣元，不含逗號；消費彙整就填總額）,
 "direction": "in" 或 "out"（錢進主人帳戶是 in，離開是 out）,
 "kind": 以下其一：轉帳、入帳、刷卡、繳卡費、貸款、撥款、其他,
 "category": 用途分類，以下其一：餐飲、交通、購物、居家帳單、保險、投資理財、佣金收入、轉帳往來、繳卡費、貸款、其他,
 "counterparty": 對象或店家（不知道就空字串）,
 "bank": 銀行名稱（例如 富邦、國泰、永豐、LINE Bank）,
 "note": 十個字以內的簡短說明}
規則：繳款提醒、登入通知、設定變更、轉帳失敗都不是交易（is_tx=false）。絕對不要輸出任何帳號、卡號、身分證號或驗證碼，連部分號碼也不要。`;

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = admin();
  const tok = req.headers.get("x-ledger-token") ?? "", want = Deno.env.get("LEDGER_TOKEN") ?? "";
  let same = tok.length === want.length && want.length >= 32;
  for (let i = 0; same && i < want.length; i++) same = tok.charCodeAt(i) === want.charCodeAt(i);
  if (!same) return json({ error: "unauthorized" }, 401);
  const { data: b } = await db.from("arthur_brain").select("owner, spent_usd, cap_usd").limit(1).maybeSingle();
  if (!b) return json({ error: "no owner" }, 500);
  const body = await req.json().catch(() => ({}));
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 20) as { id: string; from: string; subject: string; date: string; body: string }[];
  const done: string[] = [], out: Record<string, unknown>[] = [];
  let cost = 0;
  for (const m of items) {
    if (!m?.id) continue;
    const { data: ex } = await db.from("arthur_tx").select("id").eq("owner", b.owner).eq("msg_id", m.id).maybeSingle();
    if (ex) { done.push(m.id); continue; }
    if (Number(b.spent_usd) + cost >= Number(b.cap_usd)) break;
    const text = `寄件者：${m.from}\n寄信日期：${m.date}\n主旨：${m.subject}\n內文：\n${String(m.body || "").slice(0, 3000)}`;
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "", "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 300, system: SYS, messages: [{ role: "user", content: text }] }),
      signal: AbortSignal.timeout(40_000),
    });
    if (!r.ok) { out.push({ id: m.id, error: `model ${r.status}` }); continue; }
    const j = await r.json(), u = j.usage ?? {};
    cost += (u.input_tokens ?? 0) * RATE_IN + (u.output_tokens ?? 0) * RATE_OUT;
    const raw = ((j.content ?? []) as { text?: string }[]).map((c) => c.text ?? "").join("");
    let p: Record<string, unknown> = {};
    try { p = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)); } catch { out.push({ id: m.id, error: "parse" }); continue; }
    const scrub = (v: unknown) => String(v ?? "").replace(/\d[\d\s*xX-]{5,}\d/g, "").slice(0, 40);
    const row = {
      owner: b.owner, msg_id: m.id,
      occurred_on: /^\d{4}-\d{2}-\d{2}$/.test(String(p.occurred_on)) ? p.occurred_on : null,
      amount: p.is_tx && Number(p.amount) > 0 ? Number(p.amount) : null,
      direction: p.is_tx ? (p.direction === "in" ? "in" : "out") : "none",
      kind: scrub(p.kind) || null, category: scrub(p.category) || null, counterparty: scrub(p.counterparty) || null, bank: scrub(p.bank) || null, note: scrub(p.note) || null,
    };
    const { error } = await db.from("arthur_tx").insert(row);
    if (error && !String(error.message).includes("duplicate")) { out.push({ id: m.id, error: error.message }); continue; }
    done.push(m.id); out.push({ id: m.id, tx: !!p.is_tx });
  }
  if (cost > 0) {
    await db.from("arthur_brain").update({ spent_usd: Number(b.spent_usd) + cost }).eq("owner", b.owner);
    await db.from("arthur_actions").insert({ owner: b.owner, channel: "Gmail", action: `自動記帳 ${out.filter((x) => x.tx).length} 筆`, detail: { cost_usd: Math.round(cost * 10000) / 10000, mails: items.length }, confirmed: true, result: "完成" });
  }
  return json({ done, out });
});
