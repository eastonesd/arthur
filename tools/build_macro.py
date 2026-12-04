"""美國重要經濟數據行事曆 → macro-data.js（儀表板）與 supabase/functions/jarvis-line/macro.ts（早安簡報）。

    python tools/build_macro.py

日期來源（115/12/04 查證）：
  FOMC  https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm 與 115/11/12 修訂公告
        monetary20261112a（116 年 10 月會議只談長期策略，不做利率決策）；決策公布 美東 14:00
  CPI   https://www.bls.gov/schedule/news_release/cpi.htm      美東 08:30
  PPI   https://www.bls.gov/schedule/news_release/ppi.htm      美東 08:30
  非農  https://www.bls.gov/schedule/news_release/empSit.htm   美東 08:30
時間一律換成台北時間（美國夏令時間自動處理）。官方改期時改這裡再重跑。
"""
import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

NY, TPE = ZoneInfo("America/New_York"), ZoneInfo("Asia/Taipei")
ROOT = Path(__file__).resolve().parents[1]

FOMC = ["2026-12-09", "2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15",
        "2027-11-17"]          # 決策日（會議第二天）；2027-10-27 為策略會議，不公布利率決策
CPI = {"2026-12-10": "11 月", "2027-01-13": "12 月", "2027-02-11": "1 月", "2027-03-10": "2 月", "2027-04-13": "3 月",
       "2027-05-12": "4 月", "2027-06-10": "5 月", "2027-07-14": "6 月", "2027-08-11": "7 月", "2027-09-14": "8 月",
       "2027-10-14": "9 月", "2027-11-10": "10 月", "2027-12-10": "11 月"}
PPI = {"2026-12-15": "11 月", "2027-01-14": "12 月", "2027-02-12": "1 月", "2027-03-12": "2 月", "2027-04-14": "3 月",
       "2027-05-13": "4 月", "2027-06-11": "5 月", "2027-07-15": "6 月", "2027-08-10": "7 月", "2027-09-10": "8 月",
       "2027-10-15": "9 月", "2027-11-12": "10 月", "2027-12-15": "11 月"}
NFP = {"2026-12-04": "11 月", "2027-01-08": "12 月", "2027-02-05": "1 月", "2027-03-05": "2 月", "2027-04-02": "3 月",
       "2027-05-07": "4 月", "2027-06-04": "5 月", "2027-07-02": "6 月", "2027-08-06": "7 月", "2027-09-03": "8 月",
       "2027-10-08": "9 月", "2027-11-05": "10 月", "2027-12-03": "11 月"}


def tpe(day: str, hh: int, mm: int) -> datetime:
    y, m, d = map(int, day.split("-"))
    return datetime(y, m, d, hh, mm, tzinfo=NY).astimezone(TPE)


def events() -> list[dict]:
    out = [{"at": tpe(d, 14, 0), "kind": "FOMC", "title": "美國 FOMC 利率決策"} for d in FOMC]
    out += [{"at": tpe(d, 8, 30), "kind": "CPI", "title": f"美國 CPI（{m}消費者物價）"} for d, m in CPI.items()]
    out += [{"at": tpe(d, 8, 30), "kind": "PPI", "title": f"美國 PPI（{m}生產者物價）"} for d, m in PPI.items()]
    out += [{"at": tpe(d, 8, 30), "kind": "NFP", "title": f"美國非農就業（{m}）"} for d, m in NFP.items()]
    out.sort(key=lambda e: e["at"])
    return [{"date": e["at"].strftime("%Y-%m-%d"), "time": e["at"].strftime("%H:%M"), "iso": e["at"].isoformat(),
             "kind": e["kind"], "title": e["title"]} for e in out]


def main() -> None:
    ev = events()
    body = "[\n" + ",\n".join(json.dumps(e, ensure_ascii=False) for e in ev) + "\n]"
    head = "由 tools/build_macro.py 產生，請勿手改。美國重要經濟數據（台北時間）。"
    (ROOT / "macro-data.js").write_text(f"// {head}\nwindow.ARTHUR_MACRO = {body};\n", encoding="utf-8")
    (ROOT / "supabase/functions/jarvis-line/macro.ts").write_text(
        f"// {head}\nexport type MacroEvent = {{ date: string; time: string; iso: string; kind: string; title: string }};\n"
        f"export const MACRO: MacroEvent[] = {body};\n", encoding="utf-8")
    print(f"✓ {len(ev)} 筆，{ev[0]['date']} ～ {ev[-1]['date']}")


if __name__ == "__main__":
    main()
