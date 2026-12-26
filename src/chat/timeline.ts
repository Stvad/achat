import {EngineError, type Engine} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {applyDiffs, startsOver} from './diffs'
import {follow} from './follow'

const PAGE = 40
const PAGE_ARRIVES_MS = 2000

const MOST_REPEATS = 5
const FIRST_WAIT_MS = 500
/** Someone is looking at “Loading…”. */
const LONGEST_WAIT_MS = 10_000

/** For what's on the device to stay hidden while the server is asked for what's missing. */
const SOON_MS = 500
/** The most a server gives at once. */
const NEWEST_REPLIES = 100
const MOST_ANSWERS = 20
const TRY_AGAIN_MS = 5000
const LONGEST_PAUSE_MS = 60_000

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
  /** Only for a thread: replies may be missing among what's shown. The engine doesn't notice when a sync leaves
   *  some out, so this is true until the server was asked, and then nothing here counts as read. */
  readonly isBehind: boolean
  /** Asks the server again, and goes on until there's an answer. */
  catchUp(): void
  /** Resolves after the next try, whether it worked or not. */
  caughtUp(): Promise<void>
  /** Resolves once nothing is missing any more, however long that takes, and says whether anything was. */
  whole(): Promise<boolean>
  /** What's being loaded takes long, for example because the server refused. */
  readonly isHeldUp: boolean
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
  /** How many times the list has started over. */
  let starts = 0
  let isOpen = true
  /** How many requests take long. */
  let heldUp = 0
  const waiting = new Set<() => void>()
  let loading: Promise<void> | null = null
  let isBehind = threadId !== null
  /** Since it fell behind. */
  let [gotMissing, isWhole] = [false, Promise.withResolvers<void>()]
  let catchingUp: Promise<void> | null = null
  let onceMore = false
  let failures = 0
  let nextTry: ReturnType<typeof setTimeout> | undefined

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
      if (isNew) {
        reachedStart = false
        starts++
      }
      applyDiffs(items, event.diffs)
      if (isNew) {
        catchUp()
        startedOver()
      }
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
  /** Asks again after the server refused because it was asked too much, which in a browser the engine doesn't do. */
  const request = async <Answer>(ask: () => Promise<Answer>): Promise<Answer> => {
    let isMine = false
    const holdUp = () => {
      if (isMine) return
      isMine = true
      heldUp++
      void changed()
    }
    // Only a thread waits with everything it has saved. A room looks for its first unread message meanwhile.
    const timer = threadId === null ? undefined : setTimeout(holdUp, SOON_MS)
    try {
      for (let repeats = 0; ; repeats++) {
        try {
          return await ask()
        } catch (error) {
          if (!(error instanceof EngineError) || error.code !== 'rate_limited' || repeats === MOST_REPEATS) throw error
          const wait = error.retryAfterMs ?? FIRST_WAIT_MS * 2 ** repeats
          if (wait > LONGEST_WAIT_MS) throw error
          holdUp()
          await new Promise(resolve => setTimeout(resolve, wait))
          if (!isOpen) throw error
        }
      }
    } finally {
      clearTimeout(timer)
      if (isMine) {
        heldUp--
        void changed()
      }
    }
  }
  const load = async (count: number) => {
    const subscription = await followed.started
    let [before, start] = [diffs, starts]
    const {reached_end, added} = await request(() => {
      [before, start] = [diffs, starts]
      return timeline.paginate({subscription, direction: 'backward', count})
    })
    // The messages can come after the answer. Whoever asks for more by looking at what's shown would ask again.
    if (added && diffs === before) await changesWithin(PAGE_ARRIVES_MS)
    if (start === starts) reachedStart = reached_end // or it's about a list that's gone
    await changed()
  }
  const loadOlder = (count = PAGE) => loading ??= load(count).finally(() => { loading = null })

  const getMissing = async (threadId: string) => {
    await followed.started
    for (let answers = 0; answers < MOST_ANSWERS && isOpen; answers++) {
      const {added_reply: added, complete} = await request(() => timeline.refreshThread({room_id: roomId, root_event_id: threadId, count: NEWEST_REPLIES}))
      const isShown = () => added === null || items.some(item => item.event_id === added)
      const deadline = Date.now() + PAGE_ARRIVES_MS
      while (!isShown() && Date.now() < deadline) await changesWithin(deadline - Date.now())
      if (added !== null) gotMissing = true
      if (complete) return
      await loadOlder(NEWEST_REPLIES) // fills the gap that's left
    }
    throw new Error('Replies are still missing.')
  }
  const catchUp = () => {
    if (threadId === null || !isOpen) return
    if (!isBehind) [isBehind, gotMissing, isWhole] = [true, false, Promise.withResolvers()]
    // What this one is for may have come after the answer that's on its way.
    if (catchingUp) return void (onceMore = true)
    clearTimeout(nextTry)
    catchingUp = getMissing(threadId).then(() => {
      failures = 0
      if (onceMore) return
      isBehind = false
      isWhole.resolve()
    }, () => {
      nextTry = setTimeout(catchUp, Math.min(TRY_AGAIN_MS * 2 ** failures++, LONGEST_PAUSE_MS))
    }).then(() => {
      catchingUp = null
      if (onceMore) {
        onceMore = false
        catchUp()
      }
      void changed()
    })
  }
  catchUp()

  return {
    items, changesWithin, loadOlder, catchUp, opened: followed.started,
    caughtUp: async () => { while (catchingUp) await catchingUp },
    whole: async () => {
      if (threadId === null) return false
      while (isBehind) await isWhole.promise
      return gotMissing
    },
    close: () => {
      isOpen = false
      clearTimeout(nextTry)
      followed.stop()
    },
    get reachedStart() { return reachedStart },
    get isBehind() { return isBehind },
    get isHeldUp() { return heldUp > 0 },
  }
}
