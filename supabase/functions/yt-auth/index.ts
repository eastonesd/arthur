// ============================================================
// 東石影音 YouTube 重新授權（主人 115/12/05：舊權杖 11/19 失效）
//   GET（沒有參數）  → 轉到 Google 登入同意頁（用戶端 ID 讀 eastone.saga 的 docs/yt-client.json，公開資訊）
//   GET ?code=…      → 一次性代碼寫進 eastone.saga 的 .yt/code.json，觸發 yt-auth.yml 換成長期權杖並加密存檔
//   GET ?error=…     → 主人取消
// 結果頁一律轉回 GitHub Pages 的 yt-auth.html（Supabase 網域不顯示網頁）。
// 安全：代碼沒有用戶端密鑰換不到權杖；換到後 yt-auth.yml 只接受 SAGA 頻道，別的帳號授權會被拒絕。
// Secrets：ARTHUR_GITHUB_TOKEN（對 eastone.saga 有 Contents 寫入權限）
// ============================================================
const REPO = "eastonesd/eastone.saga";
const SELF = "https://kocyedkngpxckixtudku.supabase.co/functions/v1/yt-auth";
const PAGE = "https://eastonesd.github.io/eastone.saga/yt-auth.html";
const SCOPES = "https://www.googleapis.com/auth/youtube https://www.googleapis.com/auth/yt-analytics.readonly";

const go = (url: string) => new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
const done = (s: string, why = "") => go(`${PAGE}?s=${s}${why ? `&why=${encodeURIComponent(why)}` : ""}`);
const gh = (path: string, init: RequestInit = {}) => fetch(`https://api.github.com/${path}`, { ...init, headers: {
  Authorization: `Bearer ${Deno.env.get("ARTHUR_GITHUB_TOKEN") ?? ""}`, Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json", "User-Agent": "arthur" } });

Deno.serve(async (req) => {
  if (req.method !== "GET") return new Response("ok");
  const q = new URL(req.url).searchParams;
  if (q.get("error")) return done(q.get("error") === "access_denied" ? "cancel" : "err", q.get("error") ?? "");

  const code = q.get("code");
  if (!code) {
    const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/docs/yt-client.json?x=${Date.now()}`);
    const cid = r.ok ? (await r.json()).client_id : "";
    if (!cid) return done("err", "還沒準備好用戶端設定，請稍後再試");
    return go("https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
      client_id: cid, redirect_uri: SELF, response_type: "code", scope: SCOPES,
      access_type: "offline", prompt: "consent", include_granted_scopes: "true" }));
  }

  if (!/^[\w\-\/.]{10,512}$/.test(code)) return done("err", "代碼格式不對");
  const path = `repos/${REPO}/contents/.yt/code.json`;
  const cur = await gh(path);
  const sha = cur.ok ? (await cur.json()).sha : undefined;
  const body = JSON.stringify({ code, at: new Date().toISOString() }) + "\n";
  let bin = ""; for (const b of new TextEncoder().encode(body)) bin += String.fromCharCode(b);
  const put = await gh(path, { method: "PUT", body: JSON.stringify({
    message: "YouTube 重新授權：收到一次性代碼", content: btoa(bin), ...(sha ? { sha } : {}),
    committer: { name: "A.R.T.H.U.R.", email: "arthur@users.noreply.github.com" } }) });
  if (!put.ok) return done("err", `存檔失敗（GitHub ${put.status}）`);
  return done("ok");
});
