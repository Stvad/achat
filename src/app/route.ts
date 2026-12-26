import {useMemo, useSyncExternalStore} from 'react'

// The room lives in the hash, so the phone's back button returns to the room list and no
// room id is ever sent to the host serving the app.
export const roomListHref = '#/'
const PREFIX = '#/room/'
export const roomHref = (roomId: string) => PREFIX + encodeURIComponent(roomId)
/** Opens a panel (`panelsFacet`) over a room. `argument` is up to the panel, such as a message's `eventId`. */
export const panelHref = (roomId: string, panel: string, argument?: string) =>
  [roomHref(roomId), panel, ...(argument === undefined ? [] : [argument])].map((part, i) => (i ? encodeURIComponent(part) : part)).join('/')

const SCREEN = '#/screen/'
/** Opens a screen (`screensFacet`) over the room list. */
export const screenHref = (screen: string, argument?: string) =>
  SCREEN + [screen, ...(argument === undefined ? [] : [argument])].map(encodeURIComponent).join('/')

/** The shell's own screen, for the recovery key. */
export const RECOVERY = 'recovery'
export const recoveryHref = screenHref(RECOVERY)

/** The shell's own screen, for what isn't a conversation (`settingsFacet`). */
export const SETTINGS = 'settings'
export const settingsHref = screenHref(SETTINGS)

/** Opens a room at a message, given the server's id. It leads on to the room itself, so going back skips it. */
const MESSAGE = 'message'
export const messageHref = (roomId: string, eventId: string) => panelHref(roomId, MESSAGE, eventId)
export const messageIn = ({panel, argument}: Pick<Route, 'panel' | 'argument'>) => (panel === MESSAGE ? argument : null)

export interface Route {
  /** Set only when there's no room. */
  screen: string | null
  roomId: string | null
  panel: string | null
  argument: string | null
}
const ROOM_LIST: Route = {screen: null, roomId: null, panel: null, argument: null}

export const readRoute = (hash: string): Route => {
  const prefix = [PREFIX, SCREEN].find(start => hash.startsWith(start))
  if (!prefix) return ROOM_LIST
  try {
    const parts = hash.slice(prefix.length).split('/').map(decodeURIComponent)
    if (!parts[0]) return ROOM_LIST
    if (prefix === SCREEN) return {...ROOM_LIST, screen: parts[0], argument: parts[1] || null}
    return {...ROOM_LIST, roomId: parts[0], panel: parts[1] || null, argument: parts[2] || null}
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
  navigator.serviceWorker?.addEventListener('message', ({data}: MessageEvent<{openRoom?: unknown; atMessage?: unknown} | null>) => {
    if (typeof data?.openRoom !== 'string') return
    location.hash = typeof data.atMessage === 'string' ? messageHref(data.openRoom, data.atMessage) : roomHref(data.openRoom)
  })

/** Links to rooms and people open here instead of on matrix.to, wherever they are shown. */
export const followMatrixLinks = () =>
  document.addEventListener('click', event => {
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href^="https://matrix.to/#/"]')
    const elsewhere = event.ctrlKey || event.metaKey || event.shiftKey || event.altKey // asks for a new tab or window
    if (!link || elsewhere || event.defaultPrevented) return
    event.preventDefault()
    location.hash = screenHref('join', link.href)
  })

export const useRoute = (): Route => {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return useMemo(() => readRoute(hash), [hash])
}
