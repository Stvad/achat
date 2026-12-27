const TICK_MS = 5000
/** The server waits half a minute for news before it says that there is none. */
const QUIET_TICKS = 9
/** Nobody is signed in any more, or no request gets out, which the engine says itself. */
const IDLE_TICKS = 24

/**
 * Says whether messages arrive, by one number: how many times it has ticked since rooms last got an answer that the
 * engine could use. Why there was none, and how each request ended, doesn't matter. Nothing ticks while the device is
 * asleep, and what time it is doesn't count either. `tell` hears it again with each tick, for whoever begins to listen.
 */
export const watchArrival = (tell: (arrives: boolean) => void) => {
  let quiet = 0
  let idle = 0
  let isLate = false
  let ticking: ReturnType<typeof setInterval> | undefined
  const arrived = () => {
    quiet = 0
    if (isLate) tell(true)
    isLate = false
  }
  const tick = () => {
    if (++idle > IDLE_TICKS) {
      clearInterval(ticking)
      ticking = undefined
      return arrived()
    }
    if (++quiet < QUIET_TICKS) return
    isLate = true
    tell(false)
  }
  return {
    asked: () => {
      idle = 0
      ticking ??= setInterval(tick, TICK_MS)
    },
    arrived,
    /** The engine itself ended what waited for news, so there was no time for an answer. */
    beginAnew: () => { quiet = 0 },
  }
}
