/* 東石交易大腦（手機版）資料來源：登入 A.R.T.H.U.R. 後，讀雲端鏡像 trader_events（只能讀自己的）。
 * 電腦上的模擬交易每次更新都會把新事件推上來（eastone.trader 的 notify/cloud.py），這裡每 10 秒跟一次。
 * 網址加 ?day=YYYY-MM-DD 可以看指定那一天。 */
"use strict";
(() => {
  const CFG = window.JARVIS_CONFIG || {};
  const sb = window.supabase && CFG.supabaseUrl ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey) : null;
  const want = new URLSearchParams(location.search).get("day");

  function gate(msg) {
    const d = document.createElement("div");
    d.id = "gate";
    d.innerHTML = `<div class="gate-in"><div class="boot-logo">東石<span>大腦</span></div><p>${msg}</p>
      <a class="btn" href="../">前往 A.R.T.H.U.R. 登入</a></div>`;
    document.body.appendChild(d);
  }

  let run = null;
  window.EASTONE_FETCH = async () => {
    if (!sb) { gate("連不上雲端，請稍後再試。"); return { events: [], source: "—" }; }
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { gate("請先在 A.R.T.H.U.R. 用 Google 登入，再回來這一頁。"); return { events: [], source: "—" }; }
    if (!run || !want) {                                    // newest run (or the day asked for)
      let q = sb.from("trader_events").select("run, day").order("day", { ascending: false }).order("run", { ascending: false }).limit(1);
      if (want) q = q.eq("day", want);
      const { data, error } = await q;
      if (error) throw error;
      if (!data?.length) { if (!run) gate(want ? `${want} 沒有模擬交易紀錄。` : "雲端還沒有任何模擬交易紀錄。"); return { events: [], source: "—" }; }
      run = data[0].run;
    }
    const events = [];
    for (let from = 0; ; from += 1000) {                     // a day is a few hundred events at most; page anyway
      const { data, error } = await sb.from("trader_events").select("ev").eq("run", run).order("seq").range(from, from + 999);
      if (error) throw error;
      events.push(...data.map((r) => r.ev));
      if (data.length < 1000) break;
    }
    const source = `雲端鏡像 ${run}`;
    window.EASTONE_SOURCE = source;
    return { events, source };
  };
})();
