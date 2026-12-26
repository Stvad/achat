import {useEffect, useState, useSyncExternalStore} from 'react'
import type {Engine} from '@/engine/engine'

/** Phones lose their connection for moments all the time. */
export const WAIT_MS = 5000

const watchBrowser = (tell: () => void) => {
  addEventListener('online', tell)
  addEventListener('offline', tell)
  return () => {
    removeEventListener('online', tell)
    removeEventListener('offline', tell)
  }
}
const watchLooks = (tell: () => void) => {
  document.addEventListener('visibilitychange', tell)
  return () => document.removeEventListener('visibilitychange', tell)
}

/**
 * Whether there has been no connection for a while. Neither the browser nor the engine knows alone: the
 * browser says it's online in a train's Wi-Fi without internet, and the engine can take half a minute to
 * notice anything, because its request for news just stays open.
 */
export const useNoConnection = (engine: Engine): boolean => {
  const isOnline = useSyncExternalStore(watchBrowser, () => navigator.onLine)
  const isLookedAt = useSyncExternalStore(watchLooks, () => document.visibilityState === 'visible')
  const [isUnreachable, setUnreachable] = useState(false)
  useEffect(() => engine.onEvent(event => {
    if (event.type === 'sync_status' && event.state !== 'syncing') setUnreachable(event.state !== 'live')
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
