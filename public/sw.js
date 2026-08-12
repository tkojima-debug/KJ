/*
 * アプリシェルだけをキャッシュする最小構成の Service Worker。
 * 依頼データ（/api/*）はキャッシュしない — 古い状況を見せる方が困るため。
 */

const CACHE = 'kj-shell-v1';

const SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // API は常にネットワークへ

  // 画面遷移は network-first。オフライン時だけキャッシュのシェルを返す。
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/index.html')),
    );
    return;
  }

  // その他のシェル資産は stale-while-revalidate。
  // 表示は即座（キャッシュ）、裏で取得し直すので次回起動時には新しい版になる。
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then(async (response) => {
          if (response.ok) {
            const cache = await caches.open(CACHE);
            await cache.put(request, response.clone());
          }
          return response;
        })
        .catch((error) => {
          if (cached) return cached;
          throw error;
        });

      if (!cached) return network;

      event.waitUntil(network); // 裏の更新が途中で止められないようにする
      return cached;
    }),
  );
});
