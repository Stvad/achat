import {hasRoomBeside} from './beside'
import {aroundHref, changedHref, closedHere, goExactly, hasBeside, hrefBefore, hrefBehind, hrefNow, panelHref, readRoute, roomHref, roomListHref, routeBefore, routeNow, THREADS, threadHref, withoutThreadInstead, type Route} from './route'
import {SECOND_TAP_MS} from './settled'
import {focusAt} from './shortcuts/focus'

/** The address changes only a moment after `history.back()`, and going back again meanwhile would lead past where it should. */
let isGoingBack = false
for (const type of ['popstate', 'hashchange']) addEventListener(type, () => { isGoingBack = false })

/** Goes there in place of where someone is, or one step back if that's the same. Answers with where that leads. */
export const leaveTo = (to: string, isBefore = hrefBefore() === to, closed?: string): Route => {
  const before = routeBefore()
  if (!isBefore) goExactly(to, closed)
  else if (!isGoingBack) {
    isGoingBack = true
    history.back()
  }
  return isBefore ? before : readRoute(to)
}

/** The page that closing another one led back to, and when. The second half of a double tap mustn't close that too. */
let backAt = {panel: '', at: -Infinity}

/** Goes back from a panel or a thread, or to what's under it if this is where someone came in. The room under it can be
 *  one around an old message. */
export const wayBack = (roomId: string, threadId: string | null, around: string | null) => ({
  /** `under` is the page that the panel belongs to (`Panel.under`), if there's one. */
  fromPanel: (under: string | null = null) => {
    const [before, now] = [routeBefore(), routeNow()]
    if (now.panel === backAt.panel && performance.now() - backAt.at < SECOND_TAP_MS) return now
    if (under !== null) backAt = {panel: under, at: performance.now()}
    const behind = hasRoomBeside() ? hrefBehind() : null
    if (behind !== null && (under === null || readRoute(behind).panel === under)) return leaveTo(behind)
    const to = under === null ? threadHref(roomId, threadId) : panelHref(roomId, under, undefined, threadId)
    return leaveTo(aroundHref(to, around), before.roomId === roomId && before.around === around && before.threadId === threadId && before.panel === under, now.panel ?? undefined)
  },
  /** To the room, or to the page that led here, such as a search, unless somebody has closed that since. Not to another thread that was open beside it, nor to the list of
   *  threads where the thread has a button of its own for that, beside the one that closes it. */
  fromThread: () => {
    if (routeNow().isThreadInstead) return leaveTo(withoutThreadInstead(hrefNow())) // and the page that led to it stays
    const before = routeBefore()
    return leaveTo(aroundHref(roomHref(roomId), around), before.roomId === roomId && before.around === around && before.threadId === null && !(before.panel === THREADS && hasRoomBeside()) && (before.panel === null || before.panel !== closedHere()))
  },
})

/** From an older place to the room's newest messages, under whatever else is open. */
export const leaveOlderPlace = () => {
  const to = changedHref(hrefNow(), {around: null, ...(!routeNow().isThreadInstead && {at: null})})
  left = {to, at: performance.now()}
  return leaveTo(to)
}
let left = {to: '', at: -Infinity}
/** Then a tap or key can be the second half of the one that left an older place. In the usual list it would go past
 *  what's unread, or mark that as read. */
export const hasJustLeft = (timeStamp = performance.now()) => hrefNow() === left.to && timeStamp - left.at < SECOND_TAP_MS

/** Resolves once nothing is over the conversation that wasn't there at `from`, such as a photo: that belongs to the
 *  messages under it. */
export const uncovered = (from: string) => new Promise<void>(resolve => {
  const check = () => {
    const {panel} = routeNow()
    if (panel !== null && !hasBeside(routeNow()) && hrefNow() !== from) return
    removeEventListener('hashchange', check)
    resolve()
  }
  addEventListener('hashchange', check)
  check()
})

/** To the conversation that was there before, or to the room list. With `byKeys` its text box gets the focus. */
export const leaveScreen = (byKeys: boolean) => {
  const from = routeNow()
  const to = leaveTo(roomListHref, routeBefore().roomId !== null)
  if (byKeys) focusAt(to, from)
}

/** Takes the focus along if it's in what goes away. */
const withFocus = (leave: () => Route) => {
  const from = routeNow()
  const isInside = !!document.activeElement?.closest('.room > .panel')
  const to = leave()
  if (isInside) focusAt(to, from)
}

/** To the conversation, from all that's beside it or over it, also where one page led to another. If the focus was in there, the
 *  conversation's text box gets it. */
export const leaveSide = () => {
  const {roomId, around} = routeNow()
  if (roomId !== null) withFocus(() => wayBack(roomId, null, around).fromPanel())
}

/** To a page of this conversation: back to it if it led to the thread that's open, or else in place of that. */
export const leaveThreadFor = (panel: string) => {
  const {roomId, around} = routeNow()
  if (roomId === null) return
  const to = aroundHref(panelHref(roomId, panel), around)
  withFocus(() => leaveTo(to))
}
