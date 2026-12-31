// Shows what comes, and tells the server and the page whatever happens in here.
const worker = Math.random().toString(36).slice(2, 7) // another one each time the browser starts it
const windows = async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true})).map(({url, visibilityState, focused}) => ({at: new URL(url).pathname + new URL(url).hash, visibilityState, focused}))
const tell = async (what, more = {}) => fetch('/log', {method: 'POST', body: JSON.stringify({from: 'worker', worker, what, windows: await windows(), locks: (await navigator.locks.query()).held.length, ...more})}).catch(() => {})
/** In both, to see which of them the page can read afterwards. */
const keep = async n => {
  await (await caches.open('tap-lab')).put('/shown', new Response(String(n)))
  await new Promise((resolve, reject) => {
    const opening = indexedDB.open('tap-lab', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('kept')
    opening.onerror = () => reject(opening.error)
    opening.onsuccess = () => {
      const writing = opening.result.transaction('kept', 'readwrite')
      writing.objectStore('kept').put(n, 'shown')
      writing.oncomplete = () => { opening.result.close(); resolve() }
    }
  })
}
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('push', event => event.waitUntil((async () => {
  const {n, title, body, way, navigate, icon} = event.data.json()
  await self.registration.showNotification(title, {body, tag: `n${n}`, data: {n, way}, ...(icon && {icon}), ...(navigate && {navigate})})
  const [shown] = await self.registration.getNotifications({tag: `n${n}`})
  await Promise.all([keep(n).catch(() => {}), tell('shown', {n, way, navigate: shown?.navigate, knowsNavigate: 'navigate' in Notification.prototype})])
})()))
self.addEventListener('notificationclick', event => event.waitUntil((async () => {
  const {data, tag} = event.notification
  event.notification.close()
  const [open] = await self.clients.matchAll({type: 'window', includeUncontrolled: true})
  void tell('notificationclick', {tag, data})
  const came = await (open ? open.focus() : self.clients.openWindow(`/#/arrived/${data?.n}`)).then(() => 'done', String)
  open?.postMessage({clicked: data?.n})
  await tell('after the click', {tag, did: open ? 'focus' : 'open', came})
})()))
self.addEventListener('notificationclose', event => event.waitUntil(tell('notificationclose', {tag: event.notification.tag})))
