// 美國重要數據公布後，抓實際數字私訊主人（主人 115/12/05）
//   非農／CPI／PPI：美國勞工統計局公開 API（免金鑰）；FOMC：聯準會新聞稿 RSS
//   只抓得到「實際值與上期」，市場預期值沒有免費可靠的來源，所以不列。
import type { MacroEvent } from "./macro.ts";

const BLS = "https://api.bls.gov/publicAPI/v1/timeseries/data/";
const UA = { "User-Agent": "Mozilla/5.0 (A.R.T.H.U.R.)" };
type Pt = { y: number; m: number; v: number };

async function bls(ids: string[]): Promise<Record<string, Pt[]> | null> {
  const r = await fetch(BLS, { method: "POST", headers: { "Content-Type": "application/json", ...UA }, body: JSON.stringify({ seriesid: ids }) });
  if (!r.ok) return null;
  const j = await r.json();
  if (j.status !== "REQUEST_SUCCEEDED") return null;
  const out: Record<string, Pt[]> = {};
  for (const s of j.Results?.series ?? []) {
    out[s.seriesID] = (s.data ?? []).filter((d: any) => /^M(0[1-9]|1[0-2])$/.test(d.period) && d.value !== "-")
      .map((d: any) => ({ y: +d.year, m: +d.period.slice(1), v: +d.value }))
      .sort((a: Pt, b: Pt) => b.y - a.y || b.m - a.m);          // 新到舊
  }
  return out;
}
const at = (s: Pt[], y: number, m: number) => s.find((p) => p.y === y && p.m === m)?.v;
const prevYm = (y: number, m: number, k = 1) => { const t = y * 12 + (m - 1) - k; return [Math.floor(t / 12), (t % 12) + 1] as const; };
const pct = (a?: number, b?: number) => (a === undefined || b === undefined ? null : (a / b - 1) * 100);
const f1 = (x: number | null) => (x === null ? "—" : `${x >= 0 ? "+" : ""}${x.toFixed(1)}%`);
const wan = (k: number) => `${k >= 0 ? "+" : "−"}${(Math.abs(k) / 10).toFixed(1)} 萬人`;   // 千人 → 萬人

// 公告的是哪個月：標題裡的「（11 月…」；公布日在 1～2 月時，12 月份屬於去年
function refMonth(e: MacroEvent): [number, number] | null {
  const m = e.title.match(/（(\d{1,2}) ?月/);
  if (!m) return null;
  const mon = +m[1], y = +e.date.slice(0, 4), pubMon = +e.date.slice(5, 7);
  return [mon > pubMon ? y - 1 : y, mon];
}

async function nfp(e: MacroEvent) {
  const ref = refMonth(e); if (!ref) return null;
  const d = await bls(["CES0000000001", "LNS14000000"]); if (!d) return null;
  const [y, m] = ref, [py, pm] = prevYm(y, m), [qy, qm] = prevYm(y, m, 2);
  const e0 = at(d.CES0000000001 ?? [], y, m), e1 = at(d.CES0000000001 ?? [], py, pm), e2 = at(d.CES0000000001 ?? [], qy, qm);
  const u0 = at(d.LNS14000000 ?? [], y, m), u1 = at(d.LNS14000000 ?? [], py, pm);
  if (e0 === undefined || e1 === undefined) return null;               // 還沒公布
  return [
    `・新增就業：**${wan(e0 - e1)}**${e2 !== undefined ? `（上月修正後 ${wan(e1 - e2)}）` : ""}`,
    u0 !== undefined ? `・失業率：**${u0.toFixed(1)}%**${u1 !== undefined ? `（上月 ${u1.toFixed(1)}%）` : ""}` : "",
  ].filter(Boolean);
}

async function prices(e: MacroEvent, sa: string, nsa: string, coreSa?: string, coreNsa?: string) {
  const ref = refMonth(e); if (!ref) return null;
  const d = await bls([sa, nsa, ...(coreSa && coreNsa ? [coreSa, coreNsa] : [])]); if (!d) return null;
  const [y, m] = ref, [py, pm] = prevYm(y, m), [yy, ym] = prevYm(y, m, 12), [qy, qm] = prevYm(y, m, 13), [ry, rm] = prevYm(y, m, 2);
  const line = (label: string, s: Pt[], n: Pt[]) => {
    const mom = pct(at(s, y, m), at(s, py, pm)), yoy = pct(at(n, y, m), at(n, yy, ym));
    const mom1 = pct(at(s, py, pm), at(s, ry, rm)), yoy1 = pct(at(n, py, pm), at(n, qy, qm));
    if (mom === null && yoy === null) return null;
    return `・${label}：年增 **${f1(yoy)}**、月增 **${f1(mom)}**（上月 年增 ${f1(yoy1)}、月增 ${f1(mom1)}）`;
  };
  const head = line(coreSa ? "整體" : "最終需求", d[sa] ?? [], d[nsa] ?? []);
  if (!head) return null;                                              // 還沒公布
  const core = coreSa && coreNsa ? line("核心（不含食品與能源）", d[coreSa] ?? [], d[coreNsa] ?? []) : null;
  return [head, core].filter(Boolean) as string[];
}

// FOMC：聯準會新聞稿 RSS 找當次聲明，讀出利率區間與決定
const frac = (s: string) => { const m = s.match(/(\d+)(?:-(\d)\/(\d))?/); return m ? +m[1] + (m[2] ? +m[2] / +m[3] : 0) : NaN; };
async function fomc(e: MacroEvent) {
  const rss = await fetch("https://www.federalreserve.gov/feeds/press_monetary.xml", { headers: UA });
  if (!rss.ok) return null;
  const xml = await rss.text();
  const t0 = Date.parse(e.iso);
  for (const it of xml.split("<item>").slice(1)) {
    const title = it.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "", link = it.match(/<link>([\s\S]*?)<\/link>/)?.[1]?.trim();
    const pub = Date.parse(it.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? "");
    if (!/FOMC statement/i.test(title) || !link || !(Math.abs(pub - t0) < 12 * 3600_000)) continue;
    const page = await fetch(link, { headers: UA });
    if (!page.ok) return null;
    const txt = (await page.text()).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[‐‑‒–]/g, "-").replace(/\s+/g, " ");
    const r = txt.match(/decided to (lower|raise|maintain) the target range for the federal funds rate (?:by [^,]*? )?(?:at|to) ([\d\-\/]+) to ([\d\-\/]+) percent/i);
    if (!r) return null;
    const act: Record<string, string> = { lower: "降息", raise: "升息", maintain: "維持不變" };
    const bp = txt.match(/by (1\/4|1\/2|3\/4) percentage point/i)?.[1];
    const lo = frac(r[2]), hi = frac(r[3]);
    const dis = txt.match(/Voting against[^.]*\./i)?.[0];
    return [
      `・決定：**${act[r[1].toLowerCase()]}**${bp && r[1].toLowerCase() !== "maintain" ? `（${{ "1/4": "1 碼", "1/2": "2 碼", "3/4": "3 碼" }[bp]}）` : ""}`,
      `・聯邦基金利率目標區間：**${lo.toFixed(2)}%～${hi.toFixed(2)}%**`,
      dis ? "・這次有委員投反對票" : "・全體委員一致同意",
      `・聲明全文：${link}`,
    ];
  }
  return null;
}

// 回傳要私訊的文字；還沒公布或抓不到回 null（下次排程再試）
export async function macroResult(e: MacroEvent): Promise<string | null> {
  let lines: string[] | null = null;
  try {
    if (e.kind === "NFP") lines = await nfp(e);
    else if (e.kind === "CPI") lines = await prices(e, "CUSR0000SA0", "CUUR0000SA0", "CUSR0000SA0L1E", "CUUR0000SA0L1E");
    else if (e.kind === "PPI") lines = await prices(e, "WPSFD4", "WPUFD4");
    else if (e.kind === "FOMC") lines = await fomc(e);
  } catch (err) { console.error("macroResult", e.kind, err); return null; }
  if (!lines?.length) return null;
  const when = `${+e.date.slice(5, 7)}/${+e.date.slice(8, 10)} ${e.time}`;
  return [`📊 **${e.title}** 公布了（台北時間 ${when}）`, ...lines].join("\n");
}
export const macroGiveUp = (e: MacroEvent) =>
  `📊 **${e.title}** 已經公布（${+e.date.slice(5, 7)}/${+e.date.slice(8, 10)} ${e.time}），但我這次沒抓到數字，請先生直接看財經新聞。`;
