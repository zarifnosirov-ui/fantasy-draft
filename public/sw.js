// Минимальный service worker для установки PWA. Данные лиги всегда берутся из сети;
// без сети показываем простую заглушку для навигации.
const OFFLINE = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><body style='background:#0b0f0d;color:#e8efe9;font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0'><p>Нет соединения. Обновите страницу, когда интернет вернётся.</p>";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE, { headers: { "content-type": "text/html; charset=utf-8" } })));
});
