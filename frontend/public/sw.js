/*
 * Gutter service worker: lets the app open and read downloaded comics
 * with no connection to the PC (away from home Wi-Fi).
 *
 *   app (index.html, /assets/*)   network first for the page, cache for assets;
 *                                 the last good copy is used offline
 *   downloaded comic pages        from the device (the "comics" cache), filled
 *                                 by "Download for offline" in the app
 *   other API reads (lists, ...)  network first, the last good copy offline;
 *                                 those answers carry "X-Offline: 1"
 *   covers                        last good copy, refreshed in the background
 *
 * Only GET requests are handled; changes (progress, bookmarks) are kept by the
 * app itself and sent when the PC can be reached again.
 */
const SHELL = 'shell-v1'
const API = 'api-v1'
const COVERS = 'covers-v1'
const COMICS = 'comics-v1' // written by the app (offline.ts)
const KEEP = [SHELL, API, COVERS, COMICS]

// Away from home the PC's address doesn't answer at all, and a request can
// hang for a long time before failing: give up on the network quickly when a
// saved copy exists.
const NETWORK_WAIT_MS = 3500

self.addEventListener('install', (event) => {
  event.waitUntil(cacheShell().catch(() => {}))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (!KEEP.includes(key)) await caches.delete(key)
      await self.clients.claim()
    })(),
  )
})

/** Save index.html plus everything it loads; drop assets of older versions. */
async function cacheShell(html) {
  const cache = await caches.open(SHELL)
  if (!html) {
    const res = await fetch('/', { cache: 'no-store' })
    if (!res.ok) return
    html = await res.text()
    await cache.put('/', new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
  }
  const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1])
  const wanted = new Set([...assets, '/manifest.webmanifest', '/app-icon.svg', '/app-icon-192.png', '/app-icon-512.png', '/app-icon-maskable-192.png', '/app-icon-maskable-512.png', '/apple-touch-icon.png', '/favicon-32.png'])
  for (const url of wanted) {
    if (!(await cache.match(url))) {
      try {
        const r = await fetch(url)
        if (r.ok) await cache.put(url, r)
      } catch {
        /* try again next time */
      }
    }
  }
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname
    if (path.startsWith('/assets/') && !wanted.has(path)) await cache.delete(req)
  }
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms)
    promise.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    )
  })
}

/** Network first; if that fails (or is slow and a saved copy exists), the saved copy. */
async function networkFirst(request, cacheName, { key = request, mark = false, store = true } = {}) {
  const cache = await caches.open(cacheName)
  const saved = await cache.match(key)
  const fromNetwork = fetch(request).then(async (res) => {
    if (res.ok && store) await cache.put(key, res.clone())
    return res
  })
  try {
    return await (saved ? withTimeout(fromNetwork, NETWORK_WAIT_MS) : fromNetwork)
  } catch (e) {
    if (!saved) throw e
    if (!mark) return saved
    const headers = new Headers(saved.headers)
    headers.set('X-Offline', '1')
    return new Response(saved.body, { status: saved.status, statusText: saved.statusText, headers })
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  const path = url.pathname

  // the app itself
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const res = await withTimeout(fetch(request), NETWORK_WAIT_MS)
          if (res.ok) {
            const html = await res.clone().text()
            event.waitUntil(
              caches
                .open(SHELL)
                .then((c) => c.put('/', new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })))
                .then(() => cacheShell(html)),
            )
          }
          return res
        } catch {
          const saved = await caches.match('/', { cacheName: SHELL })
          return saved || new Response('Gutter is offline and this device has no saved copy yet.', { status: 503 })
        }
      })(),
    )
    return
  }
  if (path.startsWith('/assets/') || /^\/([\w-]*icon[\w-]*\.(png|svg)|manifest\.webmanifest)$/.test(path)) {
    event.respondWith(
      (async () => {
        const saved = await caches.match(request, { cacheName: SHELL })
        if (saved) return saved
        const res = await fetch(request)
        if (res.ok) (await caches.open(SHELL)).put(request, res.clone())
        return res
      })(),
    )
    return
  }

  if (!path.startsWith('/api/')) return

  // pages of downloaded comics come from the device
  if (/^\/api\/comics\/\d+\/pages\/\d+$/.test(path)) {
    event.respondWith(
      (async () => {
        const saved = await caches.match(request, { cacheName: COMICS, ignoreVary: true })
        return saved || fetch(request)
      })(),
    )
    return
  }

  // covers: show the saved one right away, refresh it in the background
  if (/^\/api\/comics\/\d+\/cover$/.test(path)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(COVERS)
        const saved = await cache.match(request)
        const refresh = fetch(request)
          .then((res) => (res.ok ? cache.put(request, res.clone()).then(() => res) : res))
          .catch(() => null)
        if (saved) {
          event.waitUntil(refresh)
          return saved
        }
        return (await refresh) || new Response('', { status: 504 })
      })(),
    )
    return
  }

  if (path === '/api/ca.crt') return

  // everything else the app reads: lists, details, bubbles, settings...
  event.respondWith(networkFirst(request, API, { mark: true }))
})
