import {aroundHref, goExactly, hrefBefore, hrefNow, readRoute, roomHref, roomListHref, routeBefore, routeNow, threadHref, type Route} from './route'
import {SECOND_TAP_MS} from './settled'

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

/** Goes back from a panel or a thread, or to what's under it if this is where someone came in. The room under it can be
 *  one around an old message. */
export const wayBack = (roomId: string, threadId: string | null, around: string | null) => ({
  fromPanel: () => {
    const before = routeBefore()
    return leaveTo(aroundHref(threadHref(roomId, threadId), around), before.roomId === roomId && before.around === around && before.threadId === threadId && before.panel === null)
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

/** To the conversation that was there before, or to the room list. */
export const leaveScreen = () => leaveTo(roomListHref, routeBefore().roomId !== null)
