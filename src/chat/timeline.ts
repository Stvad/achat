import type {Engine} from '@/engine/engine'
import type {PaginationDirection, SubscriptionId, TimelineFocusView, TimelineItemView} from '@/engine/generated/protocol'
import {applyDiffs} from './diffs'
import {follow} from './follow'

const PAGE = 40
const PAGE_ARRIVES_MS = 2000

/** One run of a room's messages, kept up to date by the engine: the newest, or those around one message. */
export interface Timeline {
  /** Unique. Item ids are only unique within one timeline. */
  readonly name: string
  readonly items: readonly TimelineItemView[]
  /** Null until it has opened. */
  readonly subscription: SubscriptionId | null
  /** Resolves once the first messages are in. */
  readonly opened: Promise<unknown>
  /** Nothing older exists. Can turn false again: after a gap in syncing, the newest messages start over. */
  readonly reachedStart: boolean
  readonly reachedEnd: boolean
  /** Loads one page, which may contain nothing visible, and resolves once its messages are shown. */
  load(direction: PaginationDirection): Promise<void>
  close(): void
}

let count = 0

export const openTimeline = (engine: Engine, roomId: string, focus: TimelineFocusView, changed: () => Promise<void>): Timeline => {
  const {timeline} = engine.rpc
  const items: TimelineItemView[] = []
  let subscription: SubscriptionId | null = null
  let reachedStart = false
  let reachedEnd = false
  let diffs = 0
  let arrived = () => {}

  const followed = follow(engine, () => timeline.subscribe({room_id: roomId, focus, hidden_events: false}), answer => {
    items.push(...answer.items)
    subscription = answer.subscription
    void changed()
  }, event => {
    if (event.type === 'timeline_diff') {
      applyDiffs(items, event.diffs)
      diffs++
      arrived()
    } else if (event.type === 'timeline_pagination') reachedStart = event.reached_start
    else return
    void changed()
  })

  return {
    items, name: `${++count}`, opened: followed.started, close: followed.stop,
    get subscription() { return subscription },
    get reachedStart() { return reachedStart },
    get reachedEnd() { return reachedEnd },
    load: async direction => {
      const subscription = await followed.started
      const before = diffs
      const {reached_end, added} = await timeline.paginate({subscription, direction, count: PAGE})
      // The messages can come after the answer. Whoever asks for more by looking at what's shown would ask again.
      if (added && diffs === before) await new Promise<void>(resolve => {
        arrived = resolve
        setTimeout(resolve, PAGE_ARRIVES_MS)
      })
      if (direction === 'backward') reachedStart = reached_end
      else reachedEnd = reached_end
      await changed()
    },
  }
}
