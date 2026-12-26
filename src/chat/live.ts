import type {ChatCore} from './core'
import type {Timeline} from './timeline'

/** The messages in an answer reach the rooms a moment after the engine has worked through it. On a fast Mac: 30 ms. */
const ARRIVES_MS = 1000
/** They come in several steps. */
const QUIET_MS = 500
/** In a busy room it's never quiet. */
const LONGEST_MS = 10_000

/** Follows whether the engine is in touch with the server. */
export const createLive = (core: ChatCore) => {
  /** When the server first answered about rooms since the engine started or was last cut off. */
  let since: number | null = null
  const waiting = new Set<() => void>()
  core.onDispose(core.engine.onRoomsAnswered(answered => {
    if (!answered) return void (since = null)
    if (since === null) {
      since = Date.now()
      setTimeout(() => void core.changed(), ARRIVES_MS)
    }
    waiting.forEach(resolve => resolve())
    waiting.clear()
  }))
  // The engine can know that there's no network while a request still waits. It says "live" for keys too, so that says nothing.
  core.onDispose(core.engine.onEvent(event => { if (event.type === 'sync_status' && (event.state === 'offline' || event.state === 'error')) since = null }))
  const answer = async (): Promise<number> => {
    while (since === null) await new Promise<void>(resolve => waiting.add(resolve))
    return since
  }

  const isLive = () => since !== null && Date.now() - since >= ARRIVES_MS

  return {
    isLive,
    /** For `ChatApi['reading']['missed']`. */
    missedIn: (room: Timeline): Promise<boolean> | null => {
      if (isLive()) return null
      const newest = () => room.items.findLast(({event_id, is_own}) => event_id !== null && !is_own)?.event_id
      return (async () => {
        await room.opened
        const before = newest()
        for (;;) {
          const answered = await answer()
          const left = (ms: number) => (since === answered ? Math.max(0, answered + ms - Date.now()) : 0)
          // Other things change too, such as who has read something.
          while (newest() === before && left(ARRIVES_MS)) await room.changesWithin(left(ARRIVES_MS))
          while (left(LONGEST_MS) && await room.changesWithin(QUIET_MS));
          if (since === answered) return newest() !== before
        }
      })()
    },
  }
}
