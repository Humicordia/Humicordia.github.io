/* Humicordia · Service Worker
 *
 * 缓存策略：
 *   - HTML（页面导航、index.html）→ network-first：先要网络，拿到就顺手更新缓存；
 *     断网时才用缓存。这样你以后改了页面，手机上刷新就能看到新版本。
 *   - 静态资源（图标、manifest 等）→ cache-first：有缓存直接用，没有才去网络要。
 *
 * 版本号怎么更新：
 *   每次改动 icon-192.png / icon-512.png / manifest.json 这类"静态资源"后，
 *   把下面 CACHE_NAME 的 v1 改成 v2、v3 …… 再提交。
 *   新 SW 激活时会自动删掉旧版本缓存。
 *   （只改 index.html 里的代码/样式时不用改版本号，HTML 走 network-first，刷新即可。）
 */
'use strict';

var CACHE_NAME = 'humicordia-v1';
var OFFLINE_URL = './index.html';

// 安装时预缓存的核心文件（相对 manifest 所在目录 / 站点根目录）
var PRECACHE_URLS = [
    './',
    './index.html',
    './manifest.json',
    './icon-192.png',
    './icon-512.png'
];

// ---------- 安装：预缓存 + 立即接管 ----------
self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_NAME).then(function (cache) {
            // 逐个缓存：某个文件缺失（比如图标还没传）不会让整个安装失败
            return Promise.all(PRECACHE_URLS.map(function (url) {
                return cache.add(new Request(url, { cache: 'reload' })).catch(function () {});
            }));
        }).then(function () {
            return self.skipWaiting();
        })
    );
});

// ---------- 激活：清掉旧版本缓存 ----------
self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys().then(function (keys) {
            return Promise.all(keys.map(function (key) {
                if (key !== CACHE_NAME && key.indexOf('humicordia-') === 0) {
                    return caches.delete(key);
                }
                return null;
            }));
        }).then(function () {
            return self.clients.claim();
        })
    );
});

// ---------- 判断是不是 HTML 请求 ----------
function isHTMLRequest(request) {
    if (request.mode === 'navigate') return true;
    if (request.destination === 'document') return true;
    try {
        var path = new URL(request.url).pathname;
        return /(^|\/)index\.html?$/i.test(path) || path.charAt(path.length - 1) === '/';
    } catch (e) {
        return false;
    }
}

// ---------- 策略一：network-first（HTML） ----------
function networkFirst(request) {
    // 用 URL 字符串去 fetch：导航请求（mode: navigate）不能再包一层 Request 传 init，
    // 否则浏览器会抛 TypeError。
    return fetch(request.url, { cache: 'no-store' })
        .then(function (response) {
            if (response && response.ok) {
                var copy = response.clone();
                // 把新 HTML 写回缓存（写失败不影响本次返回）
                return caches.open(CACHE_NAME).then(function (cache) {
                    return cache.put(request, copy);
                }).catch(function () {}).then(function () {
                    return response;
                });
            }
            return response;
        })
        .catch(function () {
            return caches.match(request, { ignoreSearch: true }).then(function (hit) {
                if (hit) return hit;
                return caches.match(OFFLINE_URL);
            }).then(function (hit) {
                if (hit) return hit;
                return new Response(
                    '<!DOCTYPE html><meta charset="utf-8"><title>离线</title>' +
                    '<body style="font-family:sans-serif;padding:40px;text-align:center">' +
                    '<h1>离线了</h1><p>当前无法联网，也还没有可用的缓存。请联网后再打开一次。</p>',
                    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
                );
            });
        });
}

// ---------- 策略二：cache-first（静态资源） ----------
function cacheFirst(request) {
    return caches.match(request).then(function (hit) {
        if (hit) return hit;
        return fetch(request).then(function (response) {
            // fetch 处理器里已经过滤掉跨域请求，这里拿到的都是同源响应
            if (response && response.ok) {
                var copy = response.clone();
                // 先把资源放进缓存再返回；缓存写失败也照常返回网络内容
                return caches.open(CACHE_NAME).then(function (cache) {
                    return cache.put(request, copy);
                }).catch(function () {}).then(function () {
                    return response;
                });
            }
            return response;
        });
    });
}

// ---------- 拦截请求 ----------
self.addEventListener('fetch', function (event) {
    var request = event.request;

    // 只处理 GET
    if (request.method !== 'GET') return;

    // 只处理同源请求，跨域的交给浏览器自己来
    var url;
    try {
        url = new URL(request.url);
    } catch (e) {
        return;
    }
    if (url.origin !== self.location.origin) return;

    if (isHTMLRequest(request)) {
        event.respondWith(networkFirst(request));
    } else {
        event.respondWith(cacheFirst(request));
    }
});
