// ============================================================
// gh-relay：GitHub Actions → 主人 Discord 私訊（115/12/09）
// 用 GitHub OIDC 驗證身分（audience = eastone-relay），只接受 eastonesd/eastone.ecommerce 的 main 分支、
// dongkui-coach、dongkui-post 工作流程送來的訊息；不需要在 GitHub 放任何 Supabase／Discord 密鑰。
// body { text }；Secret：DISCORD_BOT_TOKEN
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";

const MAIN = "0d71bf91-b41e-4410-ad1e-cf973cd15e0a";
const JWKS = createRemoteJWKSet(new URL("https://token.actions.githubusercontent.com/.well-known/jwks"));
const ALLOW = [
  { repo: "eastonesd/eastone.ecommerce", workflow: ".github/workflows/dongkui-coach.yml" },
  { repo: "eastonesd/eastone.ecommerce", workflow: ".github/workflows/dongkui-post.yml" },   // 合規檢查擋下貼文時通知主人（115/12/10）
];
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
async function dmOwner(db: any, text: string): Promise<boolean> {
  const bot = Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
  const { data: d } = await db.from("arthur_discord").select("discord_user_id").eq("owner", MAIN).maybeSingle();
  if (!bot || !d?.discord_user_id) return false;
  const H = { Authorization: `Bot ${bot}`, "Content-Type": "application/json" };
  const dm = await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: H, body: JSON.stringify({ recipient_id: d.discord_user_id }) });
  if (!dm.ok) return false;
  const ch = (await dm.json()).id;
  // 依段落切，每則不超過 1900 字
  const parts: string[] = [];
  let cur = "";
  for (const para of text.split("\n\n")) {
    if ((cur + "\n\n" + para).length > 1900 && cur) { parts.push(cur); cur = para; } else cur = cur ? cur + "\n\n" + para : para;
  }
  if (cur) parts.push(cur);
  for (const p of parts) {
    for (let i = 0; i < p.length; i += 1900) {
      const r = await fetch(`https://discord.com/api/v10/channels/${ch}/messages`, { method: "POST", headers: H, body: JSON.stringify({ content: p.slice(i, i + 1900), flags: 4 }) });
      if (!r.ok) return false;
    }
  }
  return true;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const tok = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  try {
    const { payload } = await jwtVerify(tok, JWKS, { issuer: "https://token.actions.githubusercontent.com", audience: "eastone-relay" });
    const wf = String(payload.job_workflow_ref ?? "");
    const ok = payload.ref === "refs/heads/main" && ALLOW.some((a) => payload.repository === a.repo && wf.startsWith(`${a.repo}/${a.workflow}@`));
    if (!ok) return json({ error: "not allowed" }, 403);
  } catch {
    return json({ error: "unauthorized" }, 401);
  }
  const body = await req.json().catch(() => ({}));
  const text = String(body.text ?? "").trim().slice(0, 12000);
  if (!text) return json({ error: "empty" }, 400);
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const sent = await dmOwner(db, text);
  return json({ sent }, sent ? 200 : 502);
});
