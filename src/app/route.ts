import {useMemo, useSyncExternalStore} from 'react'

// The room lives in the hash, so the phone's back button returns to the room list and no
// room id is ever sent to the host serving the app.
const PREFIX = '#/room/'
export const roomHref = (roomId: string) => PREFIX + encodeURIComponent(roomId)
/** Opens a panel (`panelsFacet`) over a room. `argument` is up to the panel, such as a message's `eventId`. */
export const panelHref = (roomId: string, panel: string, argument?: string) =>
  [roomHref(roomId), panel, ...(argument === undefined ? [] : [argument])].map((part, i) => (i ? encodeURIComponent(part) : part)).join('/')

export interface Route {
  roomId: string | null
  panel: string | null
  argument: string | null
}
const ROOM_LIST: Route = {roomId: null, panel: null, argument: null}

export const readRoute = (hash: string): Route => {
  if (!hash.startsWith(PREFIX)) return ROOM_LIST
  try {
    const [roomId, panel, argument] = hash.slice(PREFIX.length).split('/').map(decodeURIComponent)
    return roomId ? {roomId, panel: panel || null, argument: argument || null} : ROOM_LIST
  } catch {
    return ROOM_LIST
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

export const useRoute = (): Route => {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return useMemo(() => readRoute(hash), [hash])
}
