// 助理台：網頁本體（html）一律先抓網路上的新版，抓不到（離線）才用手機裡的那份；圖示、字型等才用快取
// 115/12/12 修正：舊版是「先開舊的、背景抓新的」，加上安裝時會拿到瀏覽器快取的舊檔，導致更新老是看不到
const VERSION = "desk-1.4.0";
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "../config.js", "../aurora-login.js?v=4"];
self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(CORE.map((u) => fetch(new Request(u, { cache: "reload" })).then((r) => r.ok && c.put(u, r)).catch(() => {})))));
});
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("desk-") && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.hostname === "cdn.jsdelivr.net") { e.respondWith(caches.open(VERSION).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((res) => { if (res.ok || res.type === "opaque") c.put(e.request, res.clone()); return res; }))); return; }
  if (url.origin !== location.origin) return;
  const page = e.request.mode === "navigate" || url.pathname.endsWith("/") || url.pathname.endsWith(".html") || url.pathname.endsWith(".js");
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: url.pathname.endsWith("/") || url.pathname.endsWith(".html") });
    if (page) {   // 網路優先：4 秒內拿到就用新版，順便更新快取
      try {
        const res = await Promise.race([fetch(e.request, { cache: "no-store" }), new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), 4000))]);
        if (res.ok) c.put(e.request, res.clone());
        return res;
      } catch { if (hit) return hit; return fetch(e.request); }
    }
    const net = fetch(e.request, { cache: "no-cache" }).then((res) => { if (res.ok) c.put(e.request, res.clone()); return res; }).catch(() => hit);
    if (hit) { e.waitUntil(net); return hit; }
    return net;
  }));
});
