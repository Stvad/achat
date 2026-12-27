const TICK_MS = 5000
const LATE_TICKS = 6
/** With no news the server itself answers only after half a minute, so an answer is worth this much more. */
const FOR_THE_SERVER = 3
/** Nobody is signed in any more, or the engine has given up. Either way nothing has arrived. */
const IDLE_TICKS = 24

/**
 * Says whether messages arrive, by one number: how many times it has ticked since rooms last got an answer that the
 * engine could use. So it's said after 45 seconds of silence, and after 30 if the server refuses, because then it isn't
 * waiting for news. Nothing ticks while the device is asleep, and what time it is doesn't count either.
 *
 * There's no second number, such as how often or how fast something failed, whether it was the sync for keys, or how
 * long ago by the clock. Each of those is about the reason, and every mix of reasons had a case where it was wrong.
 * Whatever is to change when it's said has to move this number.
 *
 * `tell` hears it again with each tick, for whoever begins to listen.
 */
export const watchArrival = (tell: (arrives: boolean) => void) => {
  let quiet = -FOR_THE_SERVER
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
      quiet = -FOR_THE_SERVER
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
    /** There was no time for an answer, or somebody else says why there's none. What was said stays. */
    beginAnew: () => { quiet = -FOR_THE_SERVER },
  }
}
