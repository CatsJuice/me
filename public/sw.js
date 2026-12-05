// Service worker for oooo.so.
//
// - Pages (navigations): network first, so a deploy is visible on the next load; falls back to the
//   cached copy when offline or when the network takes longer than NAV_TIMEOUT.
// - Hashed build output and immutable files (/assets, /media, /icons): cache first.
// - Other same-origin GETs (images, gifs, videos under /projects …): stale-while-revalidate.
//
// It also replaces the v1 (Nuxt PWA / Workbox) worker that was registered at this same URL: on
// activate every cache not listed below is deleted, and tabs still showing the old site reload.
const VERSION = 'v2'
const PAGES = `pages-${VERSION}`
const STATIC = `static-${VERSION}`
const RUNTIME = `runtime-${VERSION}`
const KEEP = [PAGES, STATIC, RUNTIME]
const NAV_TIMEOUT = 3000
const STATIC_MAX = 80
const RUNTIME_MAX = 150

globalThis.addEventListener('install', () => globalThis.skipWaiting())

globalThis.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    if (globalThis.registration.navigationPreload)
      await globalThis.registration.navigationPreload.enable()
    const stale = (await caches.keys()).filter(k => !KEEP.includes(k))
    await Promise.all(stale.map(k => caches.delete(k)))
    await globalThis.clients.claim()
    // Caches from the v1 site mean open tabs may be rendering it: reload them onto the new one.
    if (stale.some(k => k.startsWith('workbox-'))) {
      const tabs = await globalThis.clients.matchAll({ type: 'window' })
      tabs.forEach(c => c.navigate(c.url))
    }
  })())
})

globalThis.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET')
    return
  const url = new URL(request.url)
  if (url.origin !== globalThis.location.origin || url.pathname === '/sw.js')
    return
  // Range requests (video seeking) can't be answered from a full cached body.
  if (request.headers.has('range'))
    return

  if (request.mode === 'navigate')
    event.respondWith(page(event))
  else if (/^\/(?:assets|media|icons)\//.test(url.pathname))
    event.respondWith(cacheFirst(request, STATIC, STATIC_MAX))
  else
    event.respondWith(staleWhileRevalidate(event, RUNTIME, RUNTIME_MAX))
})

async function page(event) {
  const cache = await caches.open(PAGES)
  const network = (async () => {
    const res = (await event.preloadResponse) || (await fetch(event.request))
    if (res.ok)
      event.waitUntil(cache.put(event.request, res.clone()))
    return res
  })()
  const timeout = new Promise(resolve => setTimeout(resolve, NAV_TIMEOUT))
  try {
    const res = await Promise.race([network, timeout])
    if (res)
      return res
  }
  catch {}
  // Slow or offline: serve the cached page if we have one, otherwise keep waiting on the network.
  return (await cache.match(event.request, { ignoreSearch: true })) || network
}

async function cacheFirst(request, name, max) {
  const cache = await caches.open(name)
  const hit = await cache.match(request)
  if (hit)
    return hit
  const res = await fetch(request)
  if (res.ok) {
    await cache.put(request, res.clone())
    trim(cache, max)
  }
  return res
}

async function staleWhileRevalidate(event, name, max) {
  const cache = await caches.open(name)
  const hit = await cache.match(event.request)
  const network = fetch(event.request).then(async (res) => {
    if (res.ok && res.status === 200) {
      await cache.put(event.request, res.clone())
      trim(cache, max)
    }
    return res
  })
  if (hit) {
    event.waitUntil(network.catch(() => {}))
    return hit
  }
  return network
}

// Oldest entries first (Cache keeps insertion order): drops hashed files from earlier deploys.
async function trim(cache, max) {
  const keys = await cache.keys()
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map(k => cache.delete(k)))
}
