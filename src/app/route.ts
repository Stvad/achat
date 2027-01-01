import {useMemo, useSyncExternalStore} from 'react'
import {SECOND_TAP_MS} from './settled'

// The room lives in the hash, so the phone's back button returns to the room list and no
// room id is ever sent to the host serving the app.
export const roomListHref = '#/'
const PREFIX = '#/room/'
export const roomHref = (roomId: string) => PREFIX + encodeURIComponent(roomId)
/** Shows a room around an old message, under whatever else is open there. */
const AROUND = 'around'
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

/** All threads of a room. A panel. */
export const THREADS = 'threads'

/** Opens a room at a message, given the server's id. It leads on to the room itself, so going back skips it. */
const MESSAGE = 'message'
export const messageHref = (roomId: string, eventId: string) => panelHref(roomId, MESSAGE, eventId)
export const messageIn = ({panel, argument}: Pick<Route, 'panel' | 'argument'>) => (panel === MESSAGE ? argument : null)
/** Opens the room or thread that a new message arrived in, where reading goes on, not at that message. Like the
 *  one above, it leads on to there. `threadId` is null if it isn't known that the message is in a thread. */
const ARRIVED = 'arrived'
export const arrivedHref = (roomId: string, eventId: string, threadId: string | null = null) => panelHref(roomId, ARRIVED, eventId, threadId)
export const arrivedIn = ({panel, argument}: Pick<Route, 'panel' | 'argument'>) => (panel === ARRIVED ? argument : null)
/** The same with the cursor in the text box there, for answering that message. `threadId` is undefined if it isn't known where the message is. Asking
 *  takes time, so there's another address for one that's known to be in the room itself. */
const [WRITE, WRITE_IN_ROOM] = ['write', 'answer']
export const writeHref = (roomId: string, threadId: string | null | undefined, eventId: string) =>
  panelHref(roomId, threadId === null ? WRITE_IN_ROOM : WRITE, eventId, threadId ?? null)
export const isToWrite = ({panel}: Pick<Route, 'panel'>) => panel === WRITE || panel === WRITE_IN_ROOM
/** Whether an address that leads on to where a message is says where. */
export const saysWhere = ({panel, threadId}: Pick<Route, 'panel' | 'threadId'>) => panel === WRITE_IN_ROOM || threadId !== null

/** Whether an address goes on to another one by itself, as those above do. */
export const leadsOn = (route: Pick<Route, 'panel' | 'argument'>) => messageIn(route) !== null || arrivedIn(route) !== null || isToWrite(route)

export interface Route {
  /** Set only when there's no room. */
  screen: string | null
  roomId: string | null
  /** The old message around which the room shows. Null for the newest. */
  around: string | null
  /** Shown over the room or beside it, and under the panel. */
  threadId: string | null
  panel: string | null
  argument: string | null
}
const ROOM_LIST: Route = {screen: null, roomId: null, around: null, threadId: null, panel: null, argument: null}

export const readRoute = (hash: string): Route => {
  const prefix = [PREFIX, SCREEN].find(start => hash.startsWith(start))
  if (!prefix) return ROOM_LIST
  try {
    const parts = hash.slice(prefix.length).split('/').map(decodeURIComponent)
    if (!parts[0]) return ROOM_LIST
    if (prefix === SCREEN) return {...ROOM_LIST, screen: parts[0], argument: parts[1] || null}
    const [roomId, ...more] = parts
    const around = more[0] === AROUND && more[1] ? more[1] : null
    const over = around === null ? more : more.slice(2)
    const threadId = over[0] === THREAD && over[1] ? over[1] : null
    const [panel, argument] = threadId === null ? over : over.slice(2)
    return {...ROOM_LIST, roomId, around, threadId, panel: panel || null, argument: argument || null}
  } catch {
    return ROOM_LIST
  }
}

/** The same address, but with the room around that message under what's open, or with its newest ones. */
export const aroundHref = (href: string, around: string | null): string => {
  const {roomId, around: before} = readRoute(href)
  if (roomId === null) return href
  const over = href.slice(PREFIX.length).split('/').slice(before === null ? 1 : 3)
  return [roomHref(roomId), ...(around === null ? [] : [AROUND, encodeURIComponent(around)]), ...over].join('/')
}
/** What opens over an older place stays over it, though no link says so. A link to the room itself leads to the newest. */
const keepAround = (from: string, to: string): string => {
  const [before, next] = [readRoute(from), readRoute(to)]
  const isOver = next.threadId !== null || (next.panel !== null && !leadsOn(next))
  return before.around !== null && before.roomId === next.roomId && next.around === null && isOver ? aroundHref(to, before.around) : to
}

/** What was beside a conversation when somebody left it, as an address. Null for nothing, and where there's no space for it. */
type LeftBeside = (roomId: string) => string | null
let leftBeside: LeftBeside = () => null
/** Returns what ends it. */
export const provideLeftBeside = (find: LeftBeside) => {
  leftBeside = find
  return () => { leftBeside = () => null }
}
/** Whoever comes to a conversation from elsewhere finds beside it what was there when they left, though no link says so. In the conversation
 *  itself, the same link closes that. */
const withLeftBeside = (from: string, to: string): string => {
  const [before, next] = [readRoute(from), readRoute(to)]
  const isComing = next.roomId !== null && next.roomId !== before.roomId && next.threadId === null && next.panel === null
  const left = isComing ? leftBeside(next.roomId!) : null
  return left === null ? to : aroundHref(left, next.around)
}

interface Place {
  /** The address that going back leads to, if this one was opened from another. */
  before?: string
  /** What's beside the conversation came back with it, and nobody has used it since. So the focus isn't for that. */
  cameBack?: boolean
}
if (history.state === null) history.replaceState({} satisfies Place, '')
/** As it was when the browser told of it last. */
let current = {href: location.hash, cameBack: (history.state as Place).cameBack === true, since: -Infinity}
const isSameBeside = (one: string, other: string) => aroundHref(one, null) === aroundHref(other, null)
/** How often somebody went somewhere, and the address by then. Each look counts on from the one before, because several moves can come before the
 *  browser tells of the first. */
const visits = {count: 0, href: location.hash}
/** Whether the address changes right now without anybody going anywhere. */
let isByItself = false
/** Another number once somebody is elsewhere. Not when an address has only led on, nor when what was beside a conversation comes or goes by itself:
 *  the address alone can't tell that from somebody closing it. */
export const visitNow = (): number => {
  const href = hrefNow()
  const [before, now] = [visits.href, href].map(readRoute)
  const isStillThere = isByItself || href === visits.href || (leadsOn(before) && now.roomId === before.roomId)
  if (!isStillThere) visits.count++
  visits.href = href
  return visits.count
}
/** What becomes of an address that the browser hasn't told of yet. */
const arriving = (): {href: string; cameBack: boolean} => {
  const asked = keepAround(current.href, location.hash)
  const href = withLeftBeside(current.href, asked)
  return {href, cameBack: href !== asked || (current.cameBack && isSameBeside(current.href, href))}
}
/** Each entry in the browser's history remembers this, because nothing else says where going back leads. */
const placeNow = (): Place => (history.state as Place | null) ?? {before: current.href, cameBack: arriving().cameBack}
const noteWhereFrom = () => {
  if (history.state === null) history.replaceState(placeNow(), '', hrefNow())
  const href = location.hash
  visitNow()
  current = {href, cameBack: hasComeBack(), since: href === current.href ? current.since : performance.now()}
}
addEventListener('hashchange', noteWhereFrom)
/** Where someone is. A new address counts at once, before the browser tells of it. */
export const hrefNow = (): string => (history.state === null ? arriving().href : location.hash)
export const routeNow = (): Route => readRoute(hrefNow())
export const hasComeBack = (): boolean => placeNow().cameBack === true
/** Then a click or Enter can be the second half of the one that led here, and the same link would close what came back. */
export const hasJustComeBack = (timeStamp: number) => hasComeBack() && timeStamp - current.since < SECOND_TAP_MS
/** Somebody does something in what came back. From then on it's as if they had opened it. */
export const takeLeftBeside = () => {
  if (!hasComeBack()) return
  history.replaceState({...placeNow(), cameBack: false} satisfies Place, '', hrefNow())
  current.cameBack = false
}
/** Where the browser's back button leads from here. */
export const hrefBefore = (): string => placeNow().before ?? ''
export const routeBefore = (): Route => readRoute(hrefBefore())
const replaceFrom = (from: string, href: string) => {
  const to = withLeftBeside(from, href)
  const cameBack = to !== href || (hasComeBack() && isSameBeside(hrefNow(), to))
  history.replaceState({...placeNow(), cameBack} satisfies Place, '', to)
  dispatchEvent(new HashChangeEvent('hashchange'))
}
const byItself = (go: () => void) => {
  visitNow() // what somebody did just before
  isByItself = true
  try { go() } finally { isByItself = false }
}
/** Nobody asked for it. */
export const goByItself = (href: string) => byItself(() => replaceFrom(hrefNow(), href))
/** As `goInstead`, but to the newest messages also where that opens over an older place. */
export const goExactly = (href: string) => replaceFrom(leadsOn(routeNow()) ? hrefBefore() : hrefNow(), href) // one that leads on is no place to come from
/** As if somebody had just come to the conversation that they're in. */
export const comeAgain = () => byItself(() => replaceFrom(roomListHref, hrefNow()))
/** Goes somewhere in place of where someone is now, so going back leads to what was before that. */
export const goInstead = (href: string) => goExactly(keepAround(hrefNow(), href))

const subscribe = (listener: () => void) => {
  addEventListener('hashchange', listener)
  return () => removeEventListener('hashchange', listener)
}
/** Where a tapped notification leads, as the service worker says it (`leadTo` in public/sw.js). `at` is when it was tapped, and tells one tap from another.
 *  `address` is what a new window would open with. */
export interface Tapped { openRoom?: unknown; atMessage?: unknown; inThread?: unknown; arrived?: unknown; toWrite?: unknown; at?: unknown; address?: unknown }
/** Undefined if it isn't known whether the message is in a thread. */
const threadOf = ({inThread}: Tapped) => (typeof inThread === 'string' || inThread === null ? inThread : undefined)
/** Null if the tap leads nowhere in particular. */
export const tappedHref = (tapped: Tapped): string | null => {
  const {openRoom: roomId, atMessage, arrived, toWrite} = tapped
  if (typeof roomId !== 'string') return null
  const threadId = threadOf(tapped)
  if (typeof arrived === 'string' && toWrite === true) return writeHref(roomId, threadId, arrived)
  if (typeof atMessage === 'string') return messageHref(roomId, atMessage)
  return typeof arrived === 'string' ? arrivedHref(roomId, arrived, threadId) : threadHref(roomId, threadId ?? null)
}
export const goWhereTapped = (tapped: Tapped) => {
  const [to, threadId] = [tappedHref(tapped), threadOf(tapped)]
  if (to === null) return
  // It leads on in place of itself, and going back should lead neither to another such address nor to the same place.
  const isThere = threadId !== undefined && typeof tapped.atMessage !== 'string' && hrefNow() === threadHref(tapped.openRoom as string, threadId)
  if (leadsOn(routeNow()) || isThere) goExactly(to)
  else location.hash = to
}
/** Whether the address is that place, or where it has led on to. */
export const isWhereTapped = ({openRoom, inThread}: Tapped): boolean => {
  const {roomId, threadId} = routeNow()
  return typeof openRoom !== 'string' || (roomId === openRoom && (typeof inThread !== 'string' || threadId === inThread))
}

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
  const hash = useSyncExternalStore(subscribe, hrefNow)
  return useMemo(() => readRoute(hash), [hash])
}
