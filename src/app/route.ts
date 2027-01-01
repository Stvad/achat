import {useMemo, useSyncExternalStore} from 'react'
import {SECOND_TAP_MS} from './settled'

// The room lives in the hash, so the phone's back button returns to the room list and no
// room id is ever sent to the host serving the app.
export const roomListHref = '#/'
const PREFIX = '#/room/'
export const roomHref = (roomId: string) => PREFIX + encodeURIComponent(roomId)
/** Shows a room around an old message, under whatever else is open there. */
const AROUND = 'around'
/** The message that a link led to while something stayed beside the conversation, such as a result of the search there. After a thread, it's in that. */
const AT = 'at'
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
  /** The message that a link led to last, while what was beside the conversation stayed there. */
  at: string | null
  /** Shown over the room or beside it, and under the panel. */
  threadId: string | null
  /** The thread has the place of the conversation, because that message is in it. So the panel stays beside it. */
  isThreadInstead: boolean
  panel: string | null
  argument: string | null
}
const ROOM_LIST: Route = {screen: null, roomId: null, around: null, at: null, threadId: null, isThreadInstead: false, panel: null, argument: null}

export const readRoute = (hash: string): Route => {
  const prefix = [PREFIX, SCREEN].find(start => hash.startsWith(start))
  if (!prefix) return ROOM_LIST
  try {
    const parts = hash.slice(prefix.length).split('/').map(decodeURIComponent)
    if (!parts[0]) return ROOM_LIST
    if (prefix === SCREEN) return {...ROOM_LIST, screen: parts[0], argument: parts[1] || null}
    const [roomId, ...more] = parts
    const take = (name: string) => (more[0] === name && more[1] ? more.splice(0, 2)[1] : null)
    const [around, atInRoom, threadId] = [take(AROUND), take(AT), take(THREAD)]
    const atInThread = threadId === null ? null : take(AT)
    const [panel, argument] = more
    return {...ROOM_LIST, roomId, around, at: atInThread ?? atInRoom, threadId, isThreadInstead: atInThread !== null, panel: panel || null, argument: argument || null}
  } catch {
    return ROOM_LIST
  }
}

/** The address of a place in a room. */
const hrefOf = ({roomId, around, at, threadId, isThreadInstead, panel, argument}: Route & {roomId: string}): string => {
  const shown = at === null ? [] : [AT, at]
  return [roomHref(roomId), ...[
    ...(around === null ? [] : [AROUND, around]), ...(isThreadInstead ? [] : shown),
    ...(threadId === null ? [] : [THREAD, threadId]), ...(isThreadInstead ? shown : []),
    ...(panel === null ? [] : [panel, ...(argument === null ? [] : [argument])]),
  ].map(encodeURIComponent)].join('/')
}
/** The same address with that changed. Those outside of a room stay as they are. */
export const changedHref = (href: string, change: Partial<Omit<Route, 'screen' | 'roomId'>>): string => {
  const route = readRoute(href)
  return route.roomId === null ? href : hrefOf({...route, roomId: route.roomId, ...change})
}
/** The same address, but with the room around that message under what's open, or with its newest ones. */
export const aroundHref = (href: string, around: string | null): string => changedHref(href, {around})
/** The conversation itself is in its place again, and what's beside it stays. */
const WITHOUT_THREAD_INSTEAD = {threadId: null, isThreadInstead: false, at: null}
export const withoutThreadInstead = (href: string) => (readRoute(href).isThreadInstead ? changedHref(href, WITHOUT_THREAD_INSTEAD) : href)
/** Only what's beside the conversation, whatever that shows itself. */
export const besideHref = (href: string): string => changedHref(withoutThreadInstead(href), {around: null, at: null})

/** Whether that thread can be seen where there's space beside the conversation: no page is over it. */
export const isThreadInSight = (shown: Route, threadId: string) => shown.threadId === threadId && (shown.isThreadInstead || shown.panel === null)
/** Where a message is to be seen with what's beside the conversation in `href` left there. A thread opens beside the conversation itself. But if a link
 *  (`isLink`) leads into one while a page is there, such as a search, the thread has the place of the conversation, so that the next result is as near as
 *  the first. */
export const besideMessageHref = (href: string, {eventId, threadId, around, isLink}: {eventId: string; threadId: string | null; around: string | null; isLink: boolean}): string => {
  const shown = readRoute(href)
  if (threadId === null) return changedHref(withoutThreadInstead(href), {around, ...(isLink && {at: eventId})})
  if (isLink && shown.panel !== null) return changedHref(href, {at: eventId, threadId, isThreadInstead: true})
  return isThreadInSight(shown, threadId) ? href : aroundHref(threadHref(shown.roomId!, threadId), around)
}

/** Whether there's space beside that conversation for this page, or for anything if it's null. */
type IsBeside = (roomId: string, panel: string | null) => boolean
let isBeside: IsBeside = () => false
/** Returns what ends it. */
export const providePagesBeside = (is: IsBeside) => {
  isBeside = is
  return () => { isBeside = () => false }
}
/** Whether something is beside the conversation there. */
export const hasBeside = ({roomId, threadId, panel}: Pick<Route, 'roomId' | 'threadId' | 'panel'>): boolean =>
  roomId !== null && (threadId ?? panel) !== null && isBeside(roomId, panel)
/** Whether it lies over the conversation and all that's beside it, such as a photo, or only leads on from there. */
const isInFront = ({roomId, panel}: Route) => roomId !== null && panel !== null && isBeside(roomId, null) && !isBeside(roomId, panel)

/** What opens somewhere leaves what it doesn't take the place of, though no link says so: an older place under it, and the thread under a page.
 *  A link to the room itself leads to the newest. */
const keepUnder = (from: string, to: string): string => {
  const [before, next] = [readRoute(from), readRoute(to)]
  if (next.roomId === null || before.roomId !== next.roomId) return to
  const isOver = next.threadId !== null || (next.panel !== null && !leadsOn(next))
  const withAround = before.around !== null && next.around === null && isOver ? aroundHref(to, before.around) : to
  if (next.panel === null || next.at !== null || !isBeside(next.roomId, next.panel)) return withAround
  const {at, threadId, isThreadInstead, panel} = before
  if (isThreadInstead && (next.threadId === null || next.threadId === threadId)) return changedHref(withAround, {at, threadId, isThreadInstead})
  // The list of threads is where one is chosen, so it isn't over one.
  const isUnder = threadId !== null && next.threadId === null && next.panel !== THREADS
  return changedHref(withAround, {...(panel === next.panel && {at}), ...(isUnder && {threadId})})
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
  /** Where somebody was before something opened in front of all that (`isInFront`), if anything was beside the conversation. It's still there. */
  behind?: Behind
  /** The page that somebody closed here, if that didn't lead one step back. Then the entry before can still have it. */
  closed?: string
}
interface Behind { href: string; cameBack: boolean }
if (history.state === null) history.replaceState({} satisfies Place, '')
/** As it was when the browser told of it last. */
let current = {...(history.state as Place), href: location.hash, cameBack: (history.state as Place).cameBack === true, since: -Infinity}
const isSameBeside = (one: string, other: string) => besideHref(one) === besideHref(other)
/** What's behind an address that somebody goes to from there. */
const behindOf = (from: Behind & Pick<Place, 'behind'>, to: string): Behind | undefined => {
  const next = readRoute(to)
  if (!isInFront(next)) return undefined
  const was = readRoute(from.href)
  const {href, cameBack} = isInFront(was) ? from.behind ?? {href: roomListHref, cameBack: false} : from
  const behind = readRoute(href)
  return behind.roomId === next.roomId && hasBeside(behind) ? {href, cameBack} : undefined
}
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
const arriving = (): Behind & Pick<Place, 'behind'> => {
  const asked = keepUnder(current.behind?.href ?? current.href, location.hash)
  const href = withLeftBeside(current.href, asked)
  return {href, cameBack: href !== asked || (current.cameBack && isSameBeside(current.href, href)), behind: behindOf(current, href)}
}
/** Each entry in the browser's history remembers this, because nothing else says where going back leads. */
const placeNow = (): Place => {
  if (history.state !== null) return history.state as Place
  const {cameBack, behind} = arriving()
  return {before: current.href, cameBack, ...(behind && {behind})}
}
const noteWhereFrom = () => {
  // Such as a second click on the conversation's name: with what stays under the page it's the same address, and a step back would lead nowhere.
  const isSame = history.state === null && location.hash !== current.href && hrefNow() === current.href
  if (history.state === null) history.replaceState(placeNow(), '', hrefNow())
  if (isSame) return history.back()
  const href = location.hash
  visitNow()
  current = {...placeNow(), href, cameBack: hasComeBack(), since: href === current.href ? current.since : performance.now()}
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
export const closedHere = (): string | null => placeNow().closed ?? null
/** What's behind a photo and the like, and stays there. Null if nothing is in front of anything, or there's no space for it any more. */
export const hrefBehind = (): string | null => {
  const {behind} = placeNow()
  return behind && hasBeside(readRoute(behind.href)) ? behind.href : null
}
/** Where the conversation is and what's beside it, also while something is in front of all that. */
export const hrefShown = (): string => hrefBehind() ?? hrefNow()
/** Whoever goes from something in front to the conversation itself finds beside it what was there. To a thread that's in sight there, it's no step. */
const withBehind = (to: string): string => {
  const [next, behind] = [readRoute(to), hrefBehind()]
  if (behind === null || next.panel !== null || next.roomId !== readRoute(behind).roomId) return to
  if (next.threadId === null) return changedHref(besideHref(behind), {around: next.around})
  return next.at === null && isThreadInSight(readRoute(behind), next.threadId) ? behind : to
}
const replaceFrom = (from: string, href: string, closed?: string) => {
  const asked = withBehind(href)
  const to = withLeftBeside(from, asked)
  const {behind, ...place} = placeNow()
  const now = {href: hrefNow(), cameBack: hasComeBack(), behind}
  const shown = behind ?? now
  // Whoever follows a link from there has used it.
  const cameBack = to !== asked || (shown.cameBack && isSameBeside(shown.href, to) && readRoute(to).at === null)
  const nextBehind = behindOf(now, to)
  history.replaceState({...place, cameBack, ...(nextBehind && {behind: nextBehind}), ...(closed !== undefined && {closed})} satisfies Place, '', to)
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
export const goExactly = (href: string, closed?: string) => replaceFrom(leadsOn(routeNow()) ? hrefBefore() : hrefNow(), href, closed) // one that leads on is no place to come from
/** As with a link, but nothing else stays than what the address says. */
export const openExactly = (href: string) => {
  history.pushState({before: hrefNow()} satisfies Place, '', href)
  dispatchEvent(new HashChangeEvent('hashchange'))
}
/** As if somebody had just come to the conversation that they're in. */
export const comeAgain = () => byItself(() => replaceFrom(roomListHref, hrefNow()))
/** Goes somewhere in place of where someone is now, so going back leads to what was before that. */
export const goInstead = (href: string) => goExactly(keepUnder(hrefShown(), href))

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
  const now = routeNow()
  const isInSight = hasBeside(now) && now.roomId === tapped.openRoom && (threadId === null ? hrefNow() === besideHref(hrefNow()) : threadId !== undefined && isThreadInSight(now, threadId))
  const isThere = threadId !== undefined && typeof tapped.atMessage !== 'string' && (isInSight || hrefNow() === threadHref(tapped.openRoom as string, threadId))
  if (leadsOn(now) || isThere) goExactly(to)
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
/** What's behind a photo and the like, or null. */
export const useBehind = (): Route | null => {
  const href = useSyncExternalStore(subscribe, hrefBehind)
  return useMemo(() => (href === null ? null : readRoute(href)), [href])
}
