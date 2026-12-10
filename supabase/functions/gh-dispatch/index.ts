// 由 Supabase 排程準時觸發 GitHub Actions（GitHub 自己的定時排程常延遲或被丟掉，主人 115/12/06）
// POST，header x-cron-token，body { job, inputs? }；只允許下面清單裡的工作
// 權杖：Edge Function 密鑰 GH_DISPATCH_TOKEN（主人自己建立、自己存；只有 Actions 讀寫權限）
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
const JOBS: Record<string, { repo: string; workflow: string }> = {
  "dongkui-post": { repo: "eastonesd/eastone.ecommerce", workflow: "dongkui-post.yml" },
  "fund-backfill": { repo: "eastonesd/eastone.stock", workflow: "fund-backfill.yml" },
  "dongkui-coach": { repo: "eastonesd/eastone.ecommerce", workflow: "dongkui-coach.yml" },
  // 東石工坊（115/12/11）：短劇排程上架巡檢、平台數據
  "saga-schedule": { repo: "eastonesd/eastone.saga", workflow: "schedule.yml" },
  "saga-stats": { repo: "eastonesd/eastone.saga", workflow: "stats.yml" },
};
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const job = JOBS[String(body.job ?? "")];
  if (!job) return json({ error: "unknown job" }, 400);
  const token = Deno.env.get("GH_DISPATCH_TOKEN");
  if (!token) return json({ error: "GH_DISPATCH_TOKEN missing" }, 500);
  const inputs = Object.fromEntries(Object.entries(body.inputs ?? {}).map(([k, v]) => [k, String(v)]));
  const r = await fetch(`https://api.github.com/repos/${job.repo}/actions/workflows/${job.workflow}/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "eastone-dispatch" },
    body: JSON.stringify({ ref: "main", ...(Object.keys(inputs).length ? { inputs } : {}) }),
  });
  return json({ status: r.status, body: r.ok ? "dispatched" : (await r.text()).slice(0, 300) }, r.ok ? 200 : 502);
});
