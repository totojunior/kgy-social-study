/* New 쿠도신이치 서비스워커 — scope /kgy-social-study/
 * - 캐시 이름 'kudo-shell-v1': 앱 셸(index.html, manifest, 아이콘, 빌드된 /assets/ JS·CSS)만 캐시한다.
 * - API·Supabase(다른 출처) 요청과 POST 는 절대 캐시하지 않는다.
 * - activate 때 'kudo-' 로 시작하는 '오래된' 캐시만 지운다 (같은 origin 의 review 앱 캐시는 건드리지 않음).
 * - 설치 때 이번 빌드의 /assets/ 파일을 '전부' 미리 담는다 (필요할 때만 불러오는 지도·갤러리 chunk 포함).
 *   새로 배포하면 GitHub Pages 에서 옛 해시 파일이 사라지므로, 이미 열려 있던 옛 화면이 나중에 지도를 열어도
 *   캐시에서 꺼내 쓸 수 있게 하려는 것. 옛 빌드 파일은 몇 개(MAX_OLD_ASSETS)만 남기고 정리한다.
 */
// ↓ 두 줄은 빌드 때 vite.config.ts 의 kudoSwManifest 플러그인이 채운다 (빌드마다 내용이 달라져 새 워커가 설치됨).
const BUILD_ID = "7a1bd2172ba9";
const BUILD_ASSETS = ["assets/GalleryPage-Bx3bjlli.js","assets/busan-BJOyV_52.js","assets/capital-D5Y-_jWB.js","assets/index-BS9LtHjo.css","assets/index-Mx5p_iSl.js","assets/korea-Cv3r6WI2.js","assets/seoul-DpdbPnrO.js","assets/world-BNXiCSEM.js"];
const CACHE = "kudo-shell-v1";
const BASE = new URL(self.registration.scope).pathname; // "/kgy-social-study/"
const SHELL = [
  "",
  "index.html",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
  "icons/favicon-64.png",
].map((p) => BASE + p);
const MAX_OLD_ASSETS = 40; // 이전 빌드의 /assets/ 파일을 최대 몇 개까지 남길지
const CURRENT_ASSETS = new Set(BUILD_ASSETS.map((p) => BASE + p));
const NAV_TIMEOUT_MS = 4000;

async function precache() {
  const cache = await caches.open(CACHE);
  await Promise.all(SHELL.map((u) => cache.add(new Request(u, { cache: "reload" })).catch(() => undefined)));
  // 이번 빌드의 모든 /assets/ 파일 (해시 이름이라 이미 있으면 다시 받지 않는다)
  await Promise.all(
    [...CURRENT_ASSETS].map(async (u) => {
      if (await cache.match(u)) return;
      await cache.add(u).catch(() => undefined);
    }),
  );
  // index.html 이 가리키는 빌드 파일(/assets/…)도 미리 담아 둔다.
  try {
    const res = await fetch(BASE, { cache: "reload" });
    if (res.ok) {
      const html = await res.clone().text();
      await cache.put(BASE, res);
      const urls = [...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)].map((m) => new URL(m[1], self.location.origin + BASE).href);
      await Promise.all(urls.map((u) => cache.add(u).catch(() => undefined)));
    }
  } catch {
    /* 오프라인 설치 등: 나중에 쓰면서 채운다 */
  }
}

/** 이번 빌드 파일은 모두 두고, 이전 빌드 파일은 최근 것 MAX_OLD_ASSETS 개만 남긴다 (keys 는 넣은 순서). */
async function trimAssets(cache) {
  const old = (await cache.keys()).filter((r) => {
    const path = new URL(r.url).pathname;
    return path.startsWith(BASE + "assets/") && !CURRENT_ASSETS.has(path);
  });
  const extra = old.length - MAX_OLD_ASSETS;
  for (let i = 0; i < extra; i++) await cache.delete(old[i]);
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith("kudo-") && n !== CACHE).map((n) => caches.delete(n)));
      await trimAssets(await caches.open(CACHE)).catch(() => undefined);
      await self.clients.claim();
    })(),
  );
});

// 개발·점검용: 페이지에서 postMessage("kudo-sw-build") 하면 지금 워커의 빌드 id 를 알려 준다.
self.addEventListener("message", (event) => {
  if (event.data === "kudo-sw-build" && event.source) event.source.postMessage({ kudoSwBuild: BUILD_ID });
});

function isApiPath(pathname) {
  return /\/(functions|rest|auth|storage|realtime)\/v1\//.test(pathname);
}

async function networkFirstPage(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), NAV_TIMEOUT_MS)),
    ]);
    if (res && res.ok) cache.put(BASE, res.clone()).catch(() => undefined);
    return res;
  } catch {
    const cached = (await cache.match(BASE)) || (await cache.match(BASE + "index.html"));
    if (cached) return cached;
    return fetch(request);
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === "basic") {
    await cache.put(request, res.clone());
    trimAssets(cache).catch(() => undefined);
  }
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  const net = fetch(request)
    .then((res) => {
      if (res.ok && res.type === "basic") cache.put(request, res.clone()).catch(() => undefined);
      return res;
    })
    .catch(() => hit);
  return hit || net;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase·jsDelivr 등 다른 출처: 캐시하지 않음
  if (!url.pathname.startsWith(BASE)) return; // 범위 밖(같은 origin 의 다른 앱)
  if (isApiPath(url.pathname)) return;

  if (req.mode === "navigate") {
    event.respondWith(networkFirstPage(req));
    return;
  }
  if (url.pathname.startsWith(BASE + "assets/")) {
    event.respondWith(cacheFirst(req)); // 파일 이름에 해시가 있어 내용이 바뀌면 주소도 바뀐다
    return;
  }
  if (SHELL.includes(url.pathname)) {
    event.respondWith(staleWhileRevalidate(req));
  }
});
