/*
 * Service worker of the phone-only Gutter (npm run build:phone).
 *
 *   the app        opens from the device at once; a newer version found
 *                  online is saved in the background and used next time
 *   local/page/..  page images, from the on-device database
 *   local/cover/.. covers, from the on-device database
 *   ort/, models/  the bubble AI (large): kept once downloaded
 *
 * Every answer also carries the two headers that make the page
 * "cross-origin isolated", which lets the bubble AI use several CPU cores.
 */
const SHELL = 'gutter-shell'
const AI = 'gutter-ai'
const SCOPE = self.registration.scope // ends with "/"
const DB_NAME = 'gutter' // same as src/local/db.ts

self.addEventListener('install', (event) => {
  event.waitUntil(precache().catch(() => {}))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== SHELL && key !== AI) await caches.delete(key)
      await self.clients.claim()
    })(),
  )
})

/** Save the app (the list of files is written at build time), drop old files. */
async function precache() {
  const res = await fetch(SCOPE + 'precache.json', { cache: 'no-store' })
  if (!res.ok) return
  const { files, lazy = [] } = await res.json()
  // big AI files are saved when first used; forget those of older versions
  const ai = await caches.open(AI)
  const keep = new Set(lazy.map((f) => SCOPE + f))
  for (const req of await ai.keys()) if (!keep.has(req.url.split('?')[0])) await ai.delete(req)
  const cache = await caches.open(SHELL)
  const wanted = new Set(files.map((f) => SCOPE + f))
  wanted.add(SCOPE)
  for (const url of wanted) {
    if (url !== SCOPE && url.endsWith('.html') === false && (await cache.match(url))) continue // hashed names never change
    try {
      const r = await fetch(url, { cache: 'no-store' })
      if (r.ok) await cache.put(url === SCOPE + 'index.html' ? SCOPE : url, r)
    } catch {
      /* next time */
    }
  }
  for (const req of await cache.keys()) if (!wanted.has(req.url)) await cache.delete(req)
}

function isolated(res) {
  if (!res || res.type === 'opaque' || res.status === 0) return res
  const headers = new Headers(res.headers)
  headers.set('Cross-Origin-Opener-Policy', 'same-origin')
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp')
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

// ---------- on-device database ----------

let dbPromise = null
function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME)
    // the app creates the database; never create an empty one from here
    req.onupgradeneeded = () => req.transaction.abort()
    req.onsuccess = () => {
      const db = req.result
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      resolve(db)
    }
    req.onerror = () => {
      dbPromise = null
      reject(req.error)
    }
  })
  return dbPromise
}

async function fromDb(store, key) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).get(key)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

const blobResponse = (blob) =>
  new Response(blob, { headers: { 'Content-Type': blob.type || 'image/jpeg', 'Cache-Control': 'no-cache', 'Cross-Origin-Resource-Policy': 'same-origin' } })

async function localImage(path) {
  try {
    let m = path.match(/^local\/page\/(\d+)\/(\d+)$/)
    if (m) {
      const rec = await fromDb('pages', [Number(m[1]), Number(m[2])])
      if (rec) return blobResponse(rec.blob)
    }
    m = path.match(/^local\/cover\/(\d+)$/)
    if (m) {
      const cover = await fromDb('covers', Number(m[1]))
      if (cover) return blobResponse(cover)
      const first = await fromDb('pages', [Number(m[1]), 0])
      if (first) return blobResponse(first.blob)
    }
  } catch {
    /* fall through */
  }
  return new Response('Not found', { status: 404 })
}

// ---------- requests ----------

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName)
  const saved = await cache.match(request, { ignoreSearch: true })
  if (saved) return saved
  const res = await fetch(request)
  if (res.ok) await cache.put(request, res.clone())
  return res
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || !request.url.startsWith(SCOPE)) return
  const path = new URL(request.url).pathname.slice(new URL(SCOPE).pathname.length)

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL)
        const saved = await cache.match(SCOPE)
        const fresh = fetch(SCOPE, { cache: 'no-store' }).then(async (res) => {
          if (res.ok) {
            const html = await res.clone().text()
            // (a separate copy: `saved` itself is being shown already)
            const old = await cache.match(SCOPE).then((r) => (r ? r.text() : ''))
            await cache.put(SCOPE, res.clone())
            if (html !== old) await precache() // a new version: save its files for next time
          }
          return res
        })
        if (saved) {
          event.waitUntil(fresh.catch(() => {}))
          return isolated(saved)
        }
        try {
          return isolated(await fresh)
        } catch {
          return new Response('Gutter needs a connection the first time it opens.', { status: 503 })
        }
      })(),
    )
    return
  }

  if (path.startsWith('local/')) {
    event.respondWith(localImage(path))
    return
  }
  if (path.startsWith('ort/') || path.startsWith('models/')) {
    event.respondWith(cacheFirst(request, AI).then(isolated))
    return
  }
  event.respondWith(
    cacheFirst(request, SHELL)
      .then(isolated)
      .catch(() => new Response('', { status: 504 })),
  )
})
