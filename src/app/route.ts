import {useMemo, useSyncExternalStore} from 'react'

// The room lives in the hash, so the phone's back button returns to the room list and no
// room id is ever sent to the host serving the app.
export const roomListHref = '#/'
const PREFIX = '#/room/'
export const roomHref = (roomId: string) => PREFIX + encodeURIComponent(roomId)
/** Opens a thread over or beside its room. `threadId` is null for the room itself, as in `Message`. */
const THREAD = 'thread'
export const threadHref = (roomId: string, threadId: string | null) =>
  roomHref(roomId) + (threadId === null ? '' : `/${THREAD}/${encodeURIComponent(threadId)}`)
/** Opens a panel (`panelsFacet`) over a room, or over a thread in it. `argument` is up to the panel, such as a message's `eventId`. */
export const panelHref = (roomId: string, panel: string, argument?: string, threadId: string | null = null) =>
  [threadHref(roomId, threadId), ...[panel, ...(argument === undefined ? [] : [argument])].map(encodeURIComponent)].join('/')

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

/** Where someone finds out who a person is, by comparing emoji. The shell's warnings lead there. */
export const VERIFY_PERSON = 'verify'
export const verifyHref = (personId: string) => screenHref(VERIFY_PERSON, personId)

/** Who somebody in a room is, and what can be done about them. A panel, over a thread too. */
export const PERSON = 'person'
export const personHref = (roomId: string, personId: string, threadId: string | null) => panelHref(roomId, PERSON, personId, threadId)

/** Opens a room at a message, given the server's id. It leads on to the room itself, so going back skips it. */
const MESSAGE = 'message'
export const messageHref = (roomId: string, eventId: string) => panelHref(roomId, MESSAGE, eventId)
export const messageIn = ({panel, argument}: Pick<Route, 'panel' | 'argument'>) => (panel === MESSAGE ? argument : null)
/** Opens the room or thread that a new message arrived in, where reading goes on, not at that message. Like the
 *  one above, it leads on to there. */
const ARRIVED = 'arrived'
export const arrivedHref = (roomId: string, eventId: string) => panelHref(roomId, ARRIVED, eventId)
export const arrivedIn = ({panel, argument}: Pick<Route, 'panel' | 'argument'>) => (panel === ARRIVED ? argument : null)

/** Whether an address goes on to another one by itself, as the two above do. */
export const leadsOn = (route: Pick<Route, 'panel' | 'argument'>) => messageIn(route) !== null || arrivedIn(route) !== null

export interface Route {
  /** Set only when there's no room. */
  screen: string | null
  roomId: string | null
  /** Shown over the room or beside it, and under the panel. */
  threadId: string | null
  panel: string | null
  argument: string | null
}
const ROOM_LIST: Route = {screen: null, roomId: null, threadId: null, panel: null, argument: null}

export const readRoute = (hash: string): Route => {
  const prefix = [PREFIX, SCREEN].find(start => hash.startsWith(start))
  if (!prefix) return ROOM_LIST
  try {
    const parts = hash.slice(prefix.length).split('/').map(decodeURIComponent)
    if (!parts[0]) return ROOM_LIST
    if (prefix === SCREEN) return {...ROOM_LIST, screen: parts[0], argument: parts[1] || null}
    const [roomId, ...over] = parts
    const threadId = over[0] === THREAD && over[1] ? over[1] : null
    const [panel, argument] = threadId === null ? over : over.slice(2)
    return {...ROOM_LIST, roomId, threadId, panel: panel || null, argument: argument || null}
  } catch {
    return ROOM_LIST
  }
}

interface Place {
  /** The address that going back leads to, if this one was opened from another. */
  before?: string
}
let current = location.hash
if (history.state === null) history.replaceState({} satisfies Place, '')
/** Each entry in the browser's history remembers this, because nothing else says where going back leads. */
const noteWhereFrom = () => {
  if (history.state === null) history.replaceState({before: current} satisfies Place, '')
  current = location.hash
}
addEventListener('hashchange', noteWhereFrom)
/** Where the browser's back button leads from here. */
export const routeBefore = (): Route => readRoute((history.state as Place | null)?.before ?? '')
/** Goes somewhere in place of where someone is now, so going back leads to what was before that. */
export const goInstead = (href: string) => {
  history.replaceState(history.state, '', href)
  dispatchEvent(new HashChangeEvent('hashchange'))
}

const subscribe = (listener: () => void) => {
  addEventListener('hashchange', listener)
  return () => removeEventListener('hashchange', listener)
}
/** Tapping a notification while the app is open (public/sw.js). */
export const followNotificationTaps = () =>
  navigator.serviceWorker?.addEventListener('message', ({data}: MessageEvent<{openRoom?: unknown; atMessage?: unknown; inThread?: unknown; arrived?: unknown} | null>) => {
    if (typeof data?.openRoom !== 'string') return
    const {openRoom: roomId, atMessage, inThread, arrived} = data
    location.hash = typeof atMessage === 'string' ? messageHref(roomId, atMessage) : typeof inThread === 'string' ? threadHref(roomId, inThread) : typeof arrived === 'string' ? arrivedHref(roomId, arrived) : roomHref(roomId)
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
