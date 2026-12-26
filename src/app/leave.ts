import {goInstead, readRoute, roomListHref, routeBefore, threadHref, type Route} from './route'

/** Answers with where that leads. */
const leaveTo = (to: string, isBefore: boolean): Route => {
  const before = routeBefore()
  if (!isBefore) goInstead(to)
  else history.back()
  return isBefore ? before : readRoute(to)
}

/** Goes back from a panel or a thread, or to what's under it if this is where someone came in. */
export const wayBack = (roomId: string, threadId: string | null) => ({
  fromPanel: () => {
    const before = routeBefore()
    return leaveTo(threadHref(roomId, threadId), before.roomId === roomId && before.threadId === threadId && before.panel === null)
  },
  /** To the room, or to a list of threads. Not to another thread that was open beside it. */
  fromThread: () => {
    const before = routeBefore()
    return leaveTo(threadHref(roomId, null), before.roomId === roomId && before.threadId === null)
  },
})

/** To the conversation that was there before, or to the room list. */
export const leaveScreen = () => leaveTo(roomListHref, routeBefore().roomId !== null)
