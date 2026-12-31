import {useEffect, useState} from 'react'

const currentEntry = () => document.querySelector<HTMLScriptElement>('script[type=module][src]')?.getAttribute('src') ?? ''

/** An installed app can stay open for weeks, so it has to notice deploys by itself. The
 *  entry script's name contains a content hash: if the live page names another, there's an update. It's ready once the
 *  service worker has all of it, so that nobody waits for that after reloading. Or there's no room for it. */
export const useUpdate = (): 'ready' | 'no-room' | null => {
  const [update, setUpdate] = useState<'ready' | 'no-room' | null>(null)
  const ready = update === 'ready'
  useEffect(() => {
    if (!import.meta.env.PROD || ready) return
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      const page = await fetch('/', {cache: 'no-store'}).then(r => (r.ok ? r.text() : null), () => null)
      if (!page?.includes('<div id="root">') || page.includes(currentEntry())) return
      const controller = navigator.serviceWorker?.controller
      if (controller) controller.postMessage('keep-newest')
      else setUpdate('ready')
    }
    const timer = setInterval(check, 15 * 60_000)
    document.addEventListener('visibilitychange', check)
    // A part couldn't be loaded: a deploy took it away, or we're offline. The service worker sees more of them, if it controls this page.
    addEventListener('vite:preloadError', check)
    const hear = ({data}: MessageEvent<unknown>) => {
      if (data === 'part-missing') void check()
      if (data === 'no-room') setUpdate('no-room')
      const {here} = (data ?? {}) as {here?: unknown}
      if (typeof here === 'string' && here !== currentEntry()) setUpdate('ready')
    }
    navigator.serviceWorker?.addEventListener('message', hear)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      removeEventListener('vite:preloadError', check)
      navigator.serviceWorker?.removeEventListener('message', hear)
    }
  }, [ready])
  return update
}

/** After the start, once the browser has looked by itself. Until then a slow connection has enough to do. */
const FIRST_LOOK_MS = 20_000
const LOOK_AGAIN_MS = 60 * 60_000
/** Has the browser look for a newer service worker. By itself it does so once, right after a page has loaded, and not again if that fails:
 *  `register` leaves the one that's there. So a page that a phone keeps in memory could have an old one for days, which gets every push. */
export const keepNewestWorker = (registration: Pick<ServiceWorkerRegistration, 'update'>) => {
  let lookedAt = -Infinity
  const look = async () => {
    if (document.visibilityState !== 'visible' || Date.now() - lookedAt < LOOK_AGAIN_MS) return
    const before = lookedAt
    lookedAt = Date.now()
    await registration.update().catch(() => { lookedAt = before }) // no connection: the next time that somebody comes back
  }
  setTimeout(() => {
    void look()
    document.addEventListener('visibilitychange', () => void look())
  }, FIRST_LOOK_MS)
}

/** Has the service worker keep this version for the time without a connection. */
export const noteStarted = () => {
  if (import.meta.env.PROD) void navigator.serviceWorker?.ready.then(({active}) => active?.postMessage({started: currentEntry(), engine: document.querySelector<HTMLMetaElement>('meta[name=engine]')?.content}))
}
