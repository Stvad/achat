// Where a tap on a notification leads on iPhones and iPads. The system may only bring achat up where it was, and tells neither the page nor the
// service worker of the tap. So the page looks which notifications have gone since it was last on the screen. A dismissed one looks the same.
import type {ChatApi} from '@/chat/api'
import {goWhereTapped, hrefNow, isWhereTapped} from '@/app/route'
import {openKept} from './messagePush'

/** As public/sw.js notes it (`noteShownThere`). */
export interface Shown {at: number; tag: string; roomId: string; eventId?: string; threadId?: string; arrived?: string}
/** What was there when the page last looked. */
interface Looked {at: number; there: string[]}
/** For Settings: what achat saw when it came to the front. Nothing in it says which chat it was. */
export interface Front {
  at: number
  agent: string
  /** The address is another one than when achat was last on the screen. Missing after a start. */
  moved?: boolean
  there: number
  gone: number
  /** Since the last one that's gone was shown. */
  ago?: number
  did: 'was there' | 'went' | 'asked' | 'nothing'
}

/** Nobody swipes one away and opens achat by hand that soon: it was a tap on the banner. */
const JUST_NOW_MS = 10_000
/** The system may be opening the address just now. */
const SYSTEM_MS = 500
const MOST_NOTES = 20

const nameOf = ({tag, arrived}: Pick<Shown, 'tag' | 'arrived'>) => JSON.stringify([tag, arrived ?? null])
/** Those that have gone since the page last looked, the newest last. */
export const goneSince = (shown: readonly Shown[], there: ReadonlySet<string>, last: Looked | undefined): Shown[] =>
  shown.filter(one => !there.has(nameOf(one)) && (!last || one.at > last.at || last.there.includes(nameOf(one))))
/** Whether achat goes there by itself. Opening a chat also tells the others that it's read, so only if it surely was a tap. */
export const isSurelyTap = (gone: readonly Shown[], now: number): boolean =>
  gone.length > 0 && gone.every(({roomId}) => roomId === gone[0].roomId) && now - gone.at(-1)!.at >= 0 && now - gone.at(-1)!.at < JUST_NOW_MS

const placeOf = ({roomId, eventId, threadId, arrived}: Shown) => ({openRoom: roomId, atMessage: eventId, inThread: threadId, arrived})
export const goThere = (one: Shown): void => {
  ask(null)
  goWhereTapped(placeOf(one))
}

let asked: Shown | null = null
const listeners = new Set<() => void>()
/** What to ask about. */
export const askedAbout = (): Shown | null => asked
export const ask = (one: Shown | null): void => {
  asked = one
  listeners.forEach(listener => listener())
}
export const subscribeToAsked = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
/** Only while there's something to read, and somebody isn't there anyway. */
export const isWorthAsking = (one: Shown, chat: Pick<ChatApi, 'rooms'>): boolean =>
  !isWhereTapped(placeOf(one)) && chat.rooms().some(({id, unread}) => id === one.roomId && unread > 0)

const read = async <T,>(path: string): Promise<T | undefined> => (await (await openKept()).match(path))?.json() as Promise<T> | undefined
const keep = async (path: string, value: unknown) => (await openKept()).put(path, Response.json(value))

/** Looks what has gone, each time that achat comes to the front, and once at the start. */
export const followWaysFromTaps = (): (() => void) => {
  let [isOver, isLooking] = [false, false]
  /** Where it was when it was last on the screen. */
  let left: string | undefined
  const look = async () => {
    const at = Date.now()
    const registration = await navigator.serviceWorker?.getRegistration()
    if (!registration?.getNotifications) return
    const [shown, last] = await Promise.all([read<Shown[]>('/shown'), read<Looked>('/looked'), new Promise(resolve => setTimeout(resolve, SYSTEM_MS))])
    const there = (await registration.getNotifications()).map(({tag, data}) => nameOf({tag, arrived: (data as {arrived?: string} | null)?.arrived}))
    if (isOver || document.visibilityState !== 'visible') return // the next time, then
    const gone = goneSince(shown ?? [], new Set(there), last)
    const newest = gone.at(-1)
    const did = !newest ? 'nothing' : isWhereTapped(placeOf(newest)) ? 'was there' : isSurelyTap(gone, at) ? 'went' : 'asked'
    const moved = left === undefined ? undefined : left !== hrefNow()
    if (did === 'went') goThere(newest!)
    else if (newest) ask(did === 'asked' ? newest : null)
    await keep('/looked', {at, there} satisfies Looked)
    if (!gone.length && !there.length) return // somebody just opened achat
    const note: Front = {at, agent: navigator.userAgent, ...(moved !== undefined && {moved}), there: there.length, gone: gone.length, ...(newest && {ago: at - newest.at}), did}
    await keep('/fronts', [...await read<Front[]>('/fronts') ?? [], note].slice(-MOST_NOTES))
  }
  const onLeave = () => { left = hrefNow() }
  const onChange = () => {
    if (document.visibilityState !== 'visible') return onLeave()
    if (isLooking) return
    isLooking = true
    look().catch(error => console.warn('It isn’t known whether a notification was tapped', error)).finally(() => { isLooking = false })
  }
  onChange()
  document.addEventListener('visibilitychange', onChange)
  // A banner can be tapped while achat is on the screen, too.
  addEventListener('blur', onLeave)
  addEventListener('focus', onChange)
  return () => {
    isOver = true
    ask(null)
    document.removeEventListener('visibilitychange', onChange)
    removeEventListener('blur', onLeave)
    removeEventListener('focus', onChange)
  }
}
