import {aroundHref, goInstead, hrefBefore, hrefNow, readRoute, roomHref, roomListHref, routeBefore, threadHref, type Route} from './route'

/** Answers with where that leads. */
const leaveTo = (to: string, isBefore: boolean): Route => {
  const before = routeBefore()
  if (!isBefore) goInstead(to)
  else history.back()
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
  return leaveTo(to, hrefBefore() === to)
}

/** To the conversation that was there before, or to the room list. */
export const leaveScreen = () => leaveTo(roomListHref, routeBefore().roomId !== null)
