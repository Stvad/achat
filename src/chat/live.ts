import type {ChatCore} from './core'
import type {Timeline} from './timeline'

/** What comes with the first answer reaches the rooms a moment after the engine says that it's live. */
const ARRIVES_MS = 2000
/** It comes in several steps. */
const QUIET_MS = 500
const MOST_STEPS = 20

/** Whether the engine has heard from the server since it started or was last cut off. */
export const createLive = (core: ChatCore) => {
  let since: number | null = null
  const waiting = new Set<() => void>()
  const hear = (state: string) => {
    if (state !== 'live') return void (since = null)
    since ??= Date.now()
    waiting.forEach(resolve => resolve())
    waiting.clear()
  }
  core.onDispose(core.engine.onEvent(event => event.type === 'sync_status' && hear(event.state)))
  core.engine.rpc.session.syncStatus().then(({state}) => state === 'live' && hear(state), () => {})
  const live = () => (since === null ? new Promise<void>(resolve => waiting.add(resolve)) : Promise.resolve())

  return {
    /** For `ChatApi['reading']['missed']`. */
    missedIn: (room: Timeline): Promise<boolean> | null => {
      if (since !== null && Date.now() - since >= ARRIVES_MS) return null
      const newest = () => room.items.findLast(({event_id, is_own}) => event_id !== null && !is_own)?.event_id
      return (async () => {
        await room.opened
        const before = newest()
        await live()
        let waits = ARRIVES_MS
        for (let steps = 0; steps < MOST_STEPS && await room.changesWithin(waits); steps++) waits = QUIET_MS
        return newest() !== before
      })()
    },
  }
}
