import {useEffect, useState, useSyncExternalStore} from 'react'
import type {Engine} from '@/engine/engine'

/** Phones lose their connection for moments all the time. */
export const WAIT_MS = 5000

const watch = (tell: () => void) => {
  const stop = new AbortController()
  addEventListener('online', tell, {signal: stop.signal})
  addEventListener('offline', tell, {signal: stop.signal})
  document.addEventListener('visibilitychange', tell, {signal: stop.signal})
  return () => stop.abort()
}

type Trouble = 'offline' | 'failing'

/**
 * What has kept messages from arriving for a while. For `offline`, neither the browser nor the engine knows
 * alone: the browser says it's online in a train's Wi-Fi without internet, and the engine can take half a
 * minute to notice anything, because its request for news just stays open.
 */
export const useTrouble = (engine: Engine): Trouble | null => {
  const isOnline = useSyncExternalStore(watch, () => navigator.onLine)
  const isLookedAt = useSyncExternalStore(watch, () => document.visibilityState === 'visible')
  const [isUnreachable, setUnreachable] = useState(false)
  useEffect(() => engine.onEvent(event => {
    if (event.type === 'sync_status' && event.state !== 'syncing') setUnreachable(event.state === 'offline')
  }), [engine])
  const [isFailing, setFailing] = useState(false)
  useEffect(() => engine.onSyncState(state => {
    if (state !== 'stuck') setFailing(state === 'failing')
  }), [engine])

  // The engine also calls it offline when the server refuses.
  const trouble = !isOnline ? 'offline' : isFailing ? 'failing' : isUnreachable ? 'offline' : null
  // In the background time stands still, and what's known gets old.
  const now = isLookedAt ? trouble : null
  const [lasting, setLasting] = useState<Trouble | null>(null)
  useEffect(() => {
    if (!now) return
    const timer = setTimeout(setLasting, WAIT_MS, now)
    return () => {
      clearTimeout(timer)
      setLasting(null)
    }
  }, [now])
  return lasting
}
