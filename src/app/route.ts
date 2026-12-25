import {useSyncExternalStore} from 'react'

// The room lives in the hash, so the phone's back button returns to the room list and no
// room id is ever sent to the host serving the app.
const PREFIX = '#/room/'
export const roomHref = (roomId: string) => PREFIX + encodeURIComponent(roomId)
export const roomFromHash = (hash: string): string | null => {
  if (!hash.startsWith(PREFIX)) return null
  try {
    return decodeURIComponent(hash.slice(PREFIX.length)) || null
  } catch {
    return null
  }
}

const subscribe = (listener: () => void) => {
  addEventListener('hashchange', listener)
  return () => removeEventListener('hashchange', listener)
}
/** Tapping a notification while the app is open (public/sw.js). */
export const followNotificationTaps = () =>
  navigator.serviceWorker?.addEventListener('message', ({data}: MessageEvent<{openRoom?: unknown} | null>) => {
    if (typeof data?.openRoom === 'string') location.hash = roomHref(data.openRoom)
  })

export const useSelectedRoom = () => roomFromHash(useSyncExternalStore(subscribe, () => location.hash))
