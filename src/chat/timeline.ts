import type {Engine} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {applyDiffs, startsOver} from './diffs'
import {follow} from './follow'

const PAGE = 40
const PAGE_ARRIVES_MS = 2000

/** The messages of a room or a thread from some point up to the newest, kept up to date by the engine. */
export interface Timeline {
  readonly items: readonly TimelineItemView[]
  /** Resolves once the first messages are in. */
  readonly opened: Promise<unknown>
  /** Nothing older exists. Can turn false again: after a gap in syncing, the list starts over with the newest messages. */
  readonly reachedStart: boolean
  /** Loads one page of older messages, which may contain nothing visible, and resolves once they are
   *  shown. Asking again meanwhile gives the same page. */
  loadOlder(count?: number): Promise<void>
  /** Whether anything changes within this time. */
  changesWithin(ms: number): Promise<boolean>
  close(): void
}

/** Names a room, or a thread in it. No Matrix id has a space in it. */
export const placeOf = (roomId: string, threadId: string | null) => (threadId === null ? roomId : `${roomId} ${threadId}`)

export const openTimeline = (engine: Engine, roomId: string, changed: (atOnce?: boolean) => Promise<void>, threadId: string | null = null, startedOver = () => {}): Timeline => {
  const {timeline} = engine.rpc
  const items: TimelineItemView[] = []
  let reachedStart = false
  let diffs = 0
  const waiting = new Set<() => void>()
  let loading: Promise<void> | null = null

  const followed = follow(engine, () => timeline.subscribe({room_id: roomId, hidden_events: false, ...(threadId !== null && {focus: {kind: 'thread', root_event_id: threadId}})}), answer => {
    items.push(...answer.items)
    void changed()
  }, event => {
    /** Something sent from here appears. */
    let sending = false
    if (event.type === 'timeline_diff') {
      sending = event.diffs.some(diff => diff.op === 'push_back' && diff.value.send_state?.status === 'sending')
      // The list starts over, and there may be older messages again. The engine says so only later.
      const isNew = startsOver(event.diffs)
      if (isNew) reachedStart = false
      applyDiffs(items, event.diffs)
      if (isNew) startedOver()
      diffs++
      waiting.forEach(resolve => resolve())
    } else if (event.type === 'timeline_pagination') reachedStart = event.reached_start
    else return
    void changed(sending)
  })

  const changesWithin = (ms: number) => new Promise<boolean>(resolve => {
    const end = (changed: boolean) => {
      clearTimeout(timer)
      waiting.delete(change)
      resolve(changed)
    }
    const change = () => end(true)
    const timer = setTimeout(() => end(false), ms)
    waiting.add(change)
  })
  const load = async (count: number) => {
    const subscription = await followed.started
    const before = diffs
    const {reached_end, added} = await timeline.paginate({subscription, direction: 'backward', count})
    // The messages can come after the answer. Whoever asks for more by looking at what's shown would ask again.
    if (added && diffs === before) await changesWithin(PAGE_ARRIVES_MS)
    reachedStart = reached_end
    await changed()
  }

  return {
    items, changesWithin, opened: followed.started, close: followed.stop,
    get reachedStart() { return reachedStart },
    loadOlder: (count = PAGE) => loading ??= load(count).finally(() => { loading = null }),
  }
}
