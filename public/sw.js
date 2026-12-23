const CACHE_NAME = "flowstate-pwa-v2";
const OFFLINE_URL = "/__flowstate_offline.html";

const OFFLINE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>FLOWSTATE — Offline</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background: #0b0d10;
      color: #f3f4f6;
      font-family: system-ui, -apple-system, sans-serif;
      padding: 24px;
      text-align: center;
    }
    main {
      max-width: 360px;
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 16px;
      padding: 24px;
      background: rgba(255, 255, 255, 0.03);
    }
    h1 { margin: 0 0 8px; font-size: 18px; color: #34d399; }
    p { margin: 0; font-size: 14px; color: #9ca3af; line-height: 1.5; }
  </style>
</head>
<body>
  <main>
    <h1>FLOWSTATE is offline</h1>
    <p>Reconnect to the network to sync your activity queue and focus timer.</p>
  </main>
</body>
</html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.put(
          new Request(OFFLINE_URL),
          new Response(OFFLINE_HTML, {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
    return;
  }

  // Network-first so dynamic pages/timer stay live while providing a valid offline fallback
  event.respondWith(
    fetch(request).catch(async () => {
      if (request.mode === "navigate") {
        const offlinePage = await caches.match(OFFLINE_URL);
        if (offlinePage) return offlinePage;
      }
      const cached = await caches.match(request);
      return cached || new Response("", { status: 503, statusText: "Offline" });
    })
  );
});
