/**
 * 亞瑟自動記帳（主人 115/12/08）— 放在主人自己的 Google Apps Script 裡執行。
 * 每小時看一次 Gmail「金流」標籤的新信，交給亞瑟讀懂後記帳；記過的信貼上「金流/已記帳」。
 * 信件內容只送到亞瑟自己的伺服器。通行碼由 setup() 自己產生、存在指令碼屬性 ARTHUR_TOKEN，
 * 主人把它貼進亞瑟伺服器的 Secret LEDGER_TOKEN 一次即可（不寫在程式裡，也不經過任何人）。
 */
const ARTHUR_URL = "https://kocyedkngpxckixtudku.supabase.co/functions/v1/arthur-ledger";

function arthurLedger() {
  const token = PropertiesService.getScriptProperties().getProperty("ARTHUR_TOKEN");
  if (!token) throw new Error("缺少 ARTHUR_TOKEN");
  const done = GmailApp.getUserLabelByName("金流/已記帳") || GmailApp.createLabel("金流/已記帳");
  const threads = GmailApp.search('label:金流 -label:金流-已記帳 newer_than:30d', 0, 15);
  if (!threads.length) return;
  const items = [], byThread = {};
  threads.forEach((t) => {
    byThread[t.getId()] = [];
    t.getMessages().forEach((m) => {
      items.push({ id: m.getId(), from: m.getFrom(), subject: m.getSubject(), date: Utilities.formatDate(m.getDate(), "Asia/Taipei", "yyyy-MM-dd HH:mm"), body: m.getPlainBody().slice(0, 3000) });
      byThread[t.getId()].push(m.getId());
    });
  });
  const res = UrlFetchApp.fetch(ARTHUR_URL, { method: "post", contentType: "application/json", headers: { "x-ledger-token": token }, payload: JSON.stringify({ items: items.slice(0, 20) }), muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error("亞瑟回應 " + res.getResponseCode());
  const ok = new Set(JSON.parse(res.getContentText()).done || []);
  threads.forEach((t) => { if (byThread[t.getId()].every((id) => ok.has(id))) t.addLabel(done); });
}

/** 第一次設定：產生通行碼（寫在執行記錄裡給主人複製）、建立每小時排程 */
function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty("ARTHUR_TOKEN")) props.setProperty("ARTHUR_TOKEN", (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ""));
  Logger.log("請把下面這一行通行碼，貼到亞瑟伺服器的 LEDGER_TOKEN：\n" + props.getProperty("ARTHUR_TOKEN"));
  ScriptApp.getProjectTriggers().forEach((tr) => { if (tr.getHandlerFunction() === "arthurLedger") ScriptApp.deleteTrigger(tr); });
  ScriptApp.newTrigger("arthurLedger").timeBased().everyHours(1).create();
}
