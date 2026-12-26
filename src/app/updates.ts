import {useEffect, useState} from 'react'

const currentEntry = () => document.querySelector<HTMLScriptElement>('script[type=module][src]')?.getAttribute('src') ?? ''

/** An installed app can stay open for weeks, so it has to notice deploys by itself. The
 *  entry script's name contains a content hash: if the live page names another, there's an update. */
export const useUpdateReady = (): boolean => {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!import.meta.env.PROD || ready) return
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      const page = await fetch('/', {cache: 'no-store'}).then(r => (r.ok ? r.text() : null), () => null)
      if (page?.includes('<div id="root">') && !page.includes(currentEntry())) setReady(true)
    }
    const timer = setInterval(check, 15 * 60_000)
    document.addEventListener('visibilitychange', check)
    const missing = () => setReady(true) // a part of this version is no longer on the server
    addEventListener('vite:preloadError', missing)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      removeEventListener('vite:preloadError', missing)
    }
  }, [ready])
  return ready
}
