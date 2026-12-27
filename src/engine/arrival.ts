const TICK_MS = 5000
const LATE_TICKS = 6
/** With no news the server itself holds a request for half a minute, and the way there and back can take as long. So an
 *  answer is worth this much more. */
const FOR_THE_SERVER = 7
/** Nobody is signed in any more, or the engine has given up. Either way nothing has arrived. */
const IDLE_TICKS = 24

/**
 * Says whether messages arrive, by one number: how many times it has ticked since rooms last got an answer that the
 * engine could use. So it's said after 65 seconds of silence, and after 30 if the server refuses, because then it isn't
 * holding a request. Nothing ticks while the device is asleep, and what time it is doesn't count either.
 *
 * There's no second number, such as how often or how fast something failed, whether it was the sync for keys, or how
 * long ago by the clock. Each of those is about the reason, and every mix of reasons had a case where it was wrong.
 * Only an answer begins to count anew. A request that was given up doesn't, nor does a server that can't be reached: both
 * can go on for ever.
 *
 * `tell` hears it again with each tick, for whoever begins to listen.
 */
export const watchArrival = (tell: (arrives: boolean) => void) => {
  let quiet = 0
  let idle = 0
  let isLate = false
  let ticking: ReturnType<typeof setInterval> | undefined
  const arrived = () => {
    quiet = -FOR_THE_SERVER
    if (isLate) tell(true)
    isLate = false
  }
  const tick = () => {
    if (++idle > IDLE_TICKS) {
      clearInterval(ticking)
      ticking = undefined
      quiet = 0
      return
    }
    if (++quiet < LATE_TICKS) return
    isLate = true
    tell(false)
  }
  return {
    asked: () => {
      idle = 0
      ticking ??= setInterval(tick, TICK_MS)
    },
    arrived,
    refused: () => { quiet = Math.max(quiet, 0) },
  }
}
