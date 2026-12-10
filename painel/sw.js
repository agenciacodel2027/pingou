const CACHE = "pingou-painel-v8";
const SHELL = [
  "./",
  "./index.html",
  "./painel.css",
  "./auth.js?v=1",
  "./manifest.webmanifest",
  "../marca/simbolo.svg?v=20261209-5",
  "../marca/icone-192.png",
  "../marca/icone-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("pingou-painel-") && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return; // Requisições de cobrança e autenticação nunca entram no cache.
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) caches.open(CACHE).then(cache => cache.put("./index.html", response.clone()));
      return response;
    }).catch(() => caches.match(request).then(cached => cached || caches.match("./index.html"))));
    return;
  }

  event.respondWith(caches.open(CACHE).then(cache => fetch(request).then(response => {
    if (response.ok && (url.pathname.includes("/pingou/painel/") || url.pathname.includes("/pingou/marca/"))) cache.put(request, response.clone());
    return response;
  }).catch(() => cache.match(request))));
});
