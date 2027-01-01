import type {ChatCore} from './core'
import type {Timeline} from './timeline'

/** The messages in an answer reach the rooms a moment after the engine has worked through it. On a fast Mac: 30 ms. */
const ARRIVES_MS = 1000
/** They come in several steps. */
const QUIET_MS = 500
/** In a busy room it's never quiet. */
const LONGEST_MS = 10_000

/** Without news it still answers every half minute. After longer, the device was asleep. */
const FRESH_MS = 45_000

/** Follows whether the engine is in touch with the server. */
export const createLive = (core: ChatCore) => {
  /** When the server first answered about rooms since the engine started, was cut off or slept, and when last. */
  let [since, last]: (number | null)[] = [null, null]
  const waiting = new Set<() => void>()
  const inTouch = () => (last !== null && Date.now() - last < FRESH_MS ? since : null)
  const isLive = () => {
    const began = inTouch()
    return began !== null && Date.now() - began >= ARRIVES_MS
  }
  const lose = () => {
    if (since === null) return
    since = last = null
    void core.changed()
  }
  core.onDispose(core.engine.onRoomsAnswered(answered => {
    if (!answered) return lose()
    if (inTouch() === null) {
      since = Date.now()
      void core.changed() // nobody may have noticed the silence, as when the device slept
      setTimeout(() => void core.changed(), ARRIVES_MS + 10) // by the clock, a timer can be a moment early
    }
    last = Date.now()
    waiting.forEach(resolve => resolve())
    waiting.clear()
  }))
  // The engine can know that there's no network while a request still waits. It says "live" for keys too, so that says nothing.
  core.onDispose(core.engine.onEvent(event => { if (event.type === 'sync_status' && (event.state === 'offline' || event.state === 'error')) lose() }))
  const answer = async (): Promise<number> => {
    for (;;) {
      const began = inTouch()
      if (began !== null) return began
      await new Promise<void>(resolve => waiting.add(resolve))
    }
  }

  return {
    isLive,
    /** For `ChatApi['reading']['missed']`. */
    missedIn: (room: Timeline): Promise<boolean> | null => {
      if (isLive()) return room.isBehind ? room.whole() : null
      const newest = () => room.items.findLast(({event_id, is_own}) => event_id !== null && !is_own)?.event_id
      return (async () => {
        await room.opened
        const [before, finds] = [newest(), room.finds]
        for (;;) {
          const answered = await answer()
          const left = (ms: number) => (since === answered ? Math.max(0, answered + ms - Date.now()) : 0)
          // Other things change too, such as who has read something.
          while (newest() === before && left(ARRIVES_MS)) await room.changesWithin(left(ARRIVES_MS))
          while (left(LONGEST_MS) && await room.changesWithin(QUIET_MS));
          // It can have been found already, and then have fallen behind again, as when the connection was gone for a moment.
          if (since === answered) return await room.whole() || room.finds > finds || newest() !== before
        }
      })()
    },
  }
}
