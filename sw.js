/* 離線快取：改版時把 VERSION 加一，舊快取會自動清掉 */
const VERSION = 'fridge-v10';
const SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './logic.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;

  // 只快取自家檔案；Gemini API 一律走網路
  if (new URL(request.url).origin !== self.location.origin) return;

  e.respondWith(
    fetch(request)
      .then((res) => {
        // 只快取成功的回應。否則伺服器暫時回 404/500 時，
        // 那個壞回應會被存起來，之後離線一直吐給使用者。
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(request);
        if (hit) return hit;

        // 只有「開啟頁面」才退回 index.html。
        // 圖片或 JS 找不到時就讓它正常失敗，
        // 不然會拿到一份 HTML 當成圖片，錯誤訊息會很難懂。
        if (request.mode === 'navigate') {
          return (await caches.match('./index.html')) || Response.error();
        }
        return Response.error();
      }),
  );
});
