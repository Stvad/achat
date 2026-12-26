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

/**
 * Whether there has been no connection for a while. Neither the browser nor the engine knows alone: the
 * browser says it's online in a train's Wi-Fi without internet, and the engine can take half a minute to
 * notice anything, because its request for news just stays open.
 */
export const useNoConnection = (engine: Engine): boolean => {
  const isOnline = useSyncExternalStore(watch, () => navigator.onLine)
  const isLookedAt = useSyncExternalStore(watch, () => document.visibilityState === 'visible')
  const [isUnreachable, setUnreachable] = useState(false)
  useEffect(() => engine.onEvent(event => {
    if (event.type === 'sync_status' && event.state !== 'syncing') setUnreachable(event.state === 'offline')
  }), [engine])

  // In the background time stands still, and what's known gets old.
  const isLost = isLookedAt && (!isOnline || isUnreachable)
  const [isLong, setLong] = useState(false)
  useEffect(() => {
    if (!isLost) return
    const timer = setTimeout(setLong, WAIT_MS, true)
    return () => {
      clearTimeout(timer)
      setLong(false)
    }
  }, [isLost])
  return isLost && isLong
}
