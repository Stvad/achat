import {aroundHref, goExactly, hrefBefore, hrefNow, panelHref, readRoute, roomHref, roomListHref, routeBefore, routeNow, threadHref, type Route} from './route'
import {SECOND_TAP_MS} from './settled'
import {focusAt} from './shortcuts/focus'

/** The address changes only a moment after `history.back()`, and going back again meanwhile would lead past where it should. */
let isGoingBack = false
for (const type of ['popstate', 'hashchange']) addEventListener(type, () => { isGoingBack = false })

/** Answers with where that leads. */
const leaveTo = (to: string, isBefore: boolean): Route => {
  const before = routeBefore()
  if (!isBefore) goExactly(to)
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
    const to = under === null ? threadHref(roomId, threadId) : panelHref(roomId, under, undefined, threadId)
    return leaveTo(aroundHref(to, around), before.roomId === roomId && before.around === around && before.threadId === threadId && before.panel === under)
  },
  /** To the room, or to a list of threads. Not to another thread that was open beside it. */
  fromThread: () => {
    const before = routeBefore()
    return leaveTo(aroundHref(roomHref(roomId), around), before.roomId === roomId && before.around === around && before.threadId === null)
  },
})

/** From an older place to the room's newest messages, under whatever else is open. */
export const leaveOlderPlace = () => {
  const to = aroundHref(hrefNow(), null)
  left = {to, at: performance.now()}
  return leaveTo(to, hrefBefore() === to)
}
let left = {to: '', at: -Infinity}
/** Then a tap or key can be the second half of the one that left an older place. In the usual list it would go past
 *  what's unread, or mark that as read. */
export const hasJustLeft = (timeStamp = performance.now()) => hrefNow() === left.to && timeStamp - left.at < SECOND_TAP_MS

/** Resolves once nothing is over the conversation that wasn't there at `from`, such as a photo: that belongs to the
 *  messages under it. */
export const uncovered = (from: string) => new Promise<void>(resolve => {
  const check = () => {
    if (routeNow().panel !== null && hrefNow() !== from) return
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

/** To the conversation, from all that's beside it or over it, also where one page led to another. Whoever was writing or choosing
 *  in there goes on in its text box. */
export const leaveSide = () => {
  const [from, before] = [routeNow(), routeBefore()]
  const {roomId, around} = from
  if (roomId === null) return
  const isInside = !!document.activeElement?.closest('.room > .panel')
  const to = leaveTo(aroundHref(roomHref(roomId), around), before.roomId === roomId && before.around === around && before.threadId === null && before.panel === null)
  if (isInside) focusAt(to, from)
}
