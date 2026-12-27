import {goInstead, panelHref, readRoute, roomListHref, routeBefore, threadHref, type Route} from './route'
import {SECOND_TAP_MS} from './settled'

/** Answers with where that leads. */
const leaveTo = (to: string, isBefore: boolean): Route => {
  const before = routeBefore()
  if (!isBefore) goInstead(to)
  else history.back()
  return isBefore ? before : readRoute(to)
}

/** The page that closing another one led back to, and when. The second half of a double tap mustn't close that too. */
let backAt = {panel: '', at: -Infinity}

/** Goes back from a panel or a thread, or to what's under it if this is where someone came in. */
export const wayBack = (roomId: string, threadId: string | null) => ({
  /** `under` is the page that the panel belongs to (`Panel.under`), if there's one. */
  fromPanel: (under: string | null = null) => {
    const [before, now] = [routeBefore(), readRoute(location.hash)]
    if (now.panel === backAt.panel && performance.now() - backAt.at < SECOND_TAP_MS) return now
    if (under !== null) backAt = {panel: under, at: performance.now()}
    const to = under === null ? threadHref(roomId, threadId) : panelHref(roomId, under, undefined, threadId)
    return leaveTo(to, before.roomId === roomId && before.threadId === threadId && before.panel === under)
  },
  /** To the room, or to a list of threads. Not to another thread that was open beside it. */
  fromThread: () => {
    const before = routeBefore()
    return leaveTo(threadHref(roomId, null), before.roomId === roomId && before.threadId === null)
  },
})

/** To the conversation that was there before, or to the room list. */
export const leaveScreen = () => leaveTo(roomListHref, routeBefore().roomId !== null)
