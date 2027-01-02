import {EngineError, type Engine} from '@/engine/engine'
import type {PaginationDirection, TimelineFocusView, TimelineItemView, VectorDiff} from '@/engine/generated/protocol'
import {isRefused, type StateChange} from './core'
import {applyDiffs, inDiffs, startsOver} from './diffs'
import {follow} from './follow'
import {asListed} from './listed'
import {createLockedReplies} from './lockedReplies'

const PAGE = 40
const PAGE_ARRIVES_MS = 2000

const MOST_REPEATS = 5
const FIRST_WAIT_MS = 500
/** Someone is looking at “Loading…”. */
const LONGEST_WAIT_MS = 10_000

/** The most a server gives at once. */
const NEWEST_REPLIES = 100
const MOST_ANSWERS = 20
const TRY_AGAIN_MS = 5000
const LOOK_AGAIN_MS = 1000
const LONGEST_PAUSE_MS = 60_000

/** The messages of a room or a thread from some point up to the newest, kept up to date by the engine. Or those of
 *  a room around one message (`centre`): then without the new ones that come, but with every change to those it has. */
export interface Timeline {
  readonly items: readonly TimelineItemView[]
  /** Resolves once the first messages are in. */
  readonly opened: Promise<unknown>
  /** See `createLockedReplies`. */
  threadOf(item: TimelineItemView): Promise<string | null>
  /** Nothing older exists. Can turn false again: after a gap in syncing, the list starts over with the newest messages. */
  readonly reachedStart: boolean
  /** Another number once older messages were loaded, the list started over, or some are gone: one that couldn't be
   *  decrypted goes when it turns out to be something that isn't listed. */
  readonly loads: number
  /** Only for a thread: the server doesn't show us how it began, as to somebody who joined the room later. */
  readonly isCutOff: boolean
  /** Loads one page of older messages, which may contain nothing visible, and resolves once they are
   *  shown. Asking again meanwhile gives the same page. */
  loadOlder(count?: number): Promise<void>
  /** Whether there may be messages after the last one here. Only around a message. */
  readonly hasNewer: boolean
  /** The same as `loadOlder`, the other way. */
  loadNewer(count?: number): Promise<void>
  /** Messages may be missing among what's shown, and then nothing here counts as read. In a thread the engine doesn't notice when a
   *  sync leaves some out, so this is true until the server was asked. In a room the list starts over without them, and older pages
   *  bring them. There it's true until somebody has asked for `whole`. */
  readonly isBehind: boolean
  /** Asks the server again, and goes on until there's an answer. */
  catchUp(): void
  /** Resolves after the next try, whether it worked or not. */
  caughtUp(): Promise<void>
  /** Resolves once nothing is missing any more, however long that takes, and says whether anything was: in a room, whether
   *  something new came when its list started over. Fails when it's closed before, as after it couldn't be opened. */
  whole(): Promise<boolean>
  /** How often something was found that had been missing in a thread. `whole` says only whether anything was since it last fell behind. */
  readonly finds: number
  /** The page being loaded has to wait, because the server refused. */
  readonly isHeldUp: boolean
  /** Whether anything changes within this time. */
  changesWithin(ms: number): Promise<boolean>
  /** Puts right again what the engine can't tell of locked messages (`Options.putRight`), after more is known. */
  putRight(): void
  close(): void
}

/** Names a room, or a thread in it. No Matrix id has a space in it. */
export const placeOf = (roomId: string, threadId: string | null) => (threadId === null ? roomId : `${roomId} ${threadId}`)
export const roomOf = (place: string) => place.split(' ', 1)[0]

const idsIn = (items: readonly TimelineItemView[]) => items.flatMap(({event_id: id}) => id ?? [])

/** Not for what's new at the end, nor for a line that's no event, such as the one after what's read. */
const isLoad = (diff: VectorDiff<TimelineItemView>, items: readonly TimelineItemView[]): boolean => {
  if (diff.op === 'push_back' || diff.op === 'set') return false
  if (diff.op === 'insert' || diff.op === 'push_front') return diff.value.event_id !== null
  return diff.op !== 'remove' || items[diff.index]?.event_id !== null
}

/** What waits to be sent stays below what's new, and it has no id yet. */
const isAtEnd = (diff: VectorDiff<TimelineItemView>, items: readonly TimelineItemView[]): boolean =>
  ['push_back', 'append'].includes(diff.op) || (diff.op === 'insert' && items.slice(diff.index).every(item => item.event_id === null))

interface Options {
  startedOver?: () => void
  arrive?: (items: readonly TimelineItemView[]) => void
  /** Gets the changes of the room's state that come while it's open (`ChatCore.onState`). */
  state?: (changes: readonly StateChange[], isNewest: boolean) => void
  /** Changes in the list what the engine can't tell of a locked message. Again after each change, because the engine still can't. */
  putRight?: (items: TimelineItemView[]) => void
  /** Gets what isn't in the list because it only says something about something else, also when its key comes later. */
  hear?: (items: readonly TimelineItemView[]) => void
  /** Makes it a list around this message. */
  centre?: string | null
}
export const openTimeline = (engine: Engine, roomId: string, changed: (atOnce?: boolean) => Promise<void>, threadId: string | null = null, {startedOver = () => {}, arrive = () => {}, state = () => {}, putRight = () => {}, hear = () => {}, centre = null}: Options = {}): Timeline => {
  const {timeline} = engine.rpc
  const items: TimelineItemView[] = []
  let [reachedStart, isCutOff] = [false, false]
  let hasNewer = centre !== null
  /** How many times messages came at each end of a list around a message. */
  const came = {backward: 0, forward: 0}
  /** How many times it has changed other than by a new message at its end, as it does when a page arrives. */
  let changes = 0
  /** How many older pages have brought something. */
  let pages = 0
  let loads = 0
  /** How many times the list has started over. */
  let starts = 0
  let isOpen = true
  let isHeldUp = false
  /** A long one. */
  let refusal: {until: number; error: EngineError} | null = null
  const waiting = new Set<() => void>()
  let loading: Promise<void> | null = null
  let isBehind = threadId !== null
  /** One's own can be here before what others wrote just before it. */
  const idsOfOthers = () => idsIn(items.filter(item => !item.is_own))
  /** What a room had of others before its list started over, until somebody has asked for `whole`. */
  let idsBefore: ReadonlySet<string> | null = null
  /** The answer to whoever asks whether that left some out. */
  let leftOut: Promise<boolean> | null = null
  let finds = 0
  /** When it last fell behind. */
  let [findsBefore, isWhole] = [0, Promise.withResolvers<void>()]
  /** What was shown before the first older page that was loaded while it's behind. */
  let shownBefore: Set<string | null> | null = null
  let catchingUp: Promise<void> | null = null
  let onceMore = false
  let failures = 0
  let nextTry: ReturnType<typeof setTimeout> | undefined

  const replies = createLockedReplies(engine, roomId, threadId, items, () => void changed())
  const fillIn = () => {
    items.forEach((item, i) => { items[i] = asListed(item) })
    replies.fillIn()
    putRight(items)
  }

  const focus: TimelineFocusView | null = centre !== null ? {kind: 'event', event_id: centre} : threadId !== null ? {kind: 'thread', root_event_id: threadId} : null
  const subscribe = () => timeline.subscribe({room_id: roomId, hidden_events: false, ...(focus && {focus})})
  // Around a message, that asks the server.
  const followed = follow(engine, () => (centre === null ? subscribe() : Promise.resolve().then(() => request(subscribe))), answer => {
    arrive(answer.items)
    items.push(...answer.items)
    fillIn()
    void changed()
  }, event => {
    /** Something sent from here appears. */
    let sending = false
    if (event.type === 'timeline_diff') {
      sending = event.diffs.some(diff => diff.op === 'push_back' && diff.value.send_state?.status === 'sending')
      // The list starts over, and there may be older messages again. The engine says so only later.
      const isNew = startsOver(event.diffs)
      if (isNew) {
        if (threadId === null && centre === null && idsIn(items).length) idsBefore ??= new Set(idsOfOthers())
        reachedStart = false
        hasNewer = centre !== null
        starts++
      }
      if (!items.length || event.diffs.some(({op}) => op !== 'push_back')) changes++
      if (event.diffs.some(({op}) => op === 'push_back' || op === 'append')) came.forward++
      if (event.diffs.some(({op}) => op === 'push_front' || op === 'insert')) came.backward++
      arrive(inDiffs(event.diffs))
      for (const diff of event.diffs) {
        if (isLoad(diff, items)) loads++
        const before = diff.op === 'set' && JSON.stringify(items[diff.index]?.content) // who has read it changes, too
        const changes = inDiffs([diff]).flatMap(({content, event_id}) => (content.kind === 'state_event' && JSON.stringify(content) !== before ? [{...content, event_id}] : []))
        if (changes.length) state(changes, isAtEnd(diff, items))
        applyDiffs(items, [diff])
      }
      fillIn()
      if (isNew) {
        catchUp()
        startedOver()
      }
      waiting.forEach(resolve => resolve())
    } else if (event.type === 'timeline_pagination') {
      reachedStart = event.reached_start
      if (!event.loading) loads++ // a page can be only what isn't in the list
    } else {
      if (event.type === 'timeline_aggregations') hear(event.items)
      return
    }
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
  /** Asks again after the server refused because it was asked too much, which in a browser the engine doesn't do.
   *  If that takes longer than anybody waits, nothing here asks until it's over. */
  const request = async <Answer>(ask: () => Promise<Answer>, onRefused = () => {}): Promise<Answer> => {
    for (let repeats = 0; ; repeats++) {
      if (!isOpen) throw new Error('The conversation was closed.')
      if (refusal && Date.now() < refusal.until) throw refusal.error
      try {
        return await ask()
      } catch (error) {
        if (!(error instanceof EngineError) || error.code !== 'rate_limited') throw error
        const wait = error.retryAfterMs ?? FIRST_WAIT_MS * 2 ** repeats
        if (wait > LONGEST_WAIT_MS) {
          refusal = {until: Math.max(refusal?.until ?? 0, Date.now() + wait), error}
          throw error
        }
        if (repeats === MOST_REPEATS) throw error
        onRefused()
        await new Promise(resolve => setTimeout(resolve, wait))
      }
    }
  }
  /** Without the first message, a server says nothing about a thread, however often it's asked. So a refusal is an
   *  answer: what has come by itself is all there is. Null then. */
  const orCutOff = async <Answer>(asked: Promise<Answer>): Promise<Answer | null> => {
    try {
      return await asked
    } catch (error) {
      if (threadId === null || !isRefused(error)) throw error
      isCutOff = true
      return null
    }
  }
  const setHeldUp = (now: boolean) => {
    if (isHeldUp === now) return
    isHeldUp = now
    void changed()
  }
  const load = async (count: number) => {
    const subscription = await followed.started
    let [before, start] = [changes, starts]
    shownBefore ??= new Set(items.map(item => item.event_id))
    const answer = await orCutOff(request(() => {
      [before, start] = [changes, starts]
      return timeline.paginate({subscription, direction: 'backward', count})
    }, () => setHeldUp(true))).finally(() => setHeldUp(false))
    if (!answer) return void await changed()
    const {reached_end, added} = answer
    if (added) pages++
    // The messages can come after the answer. Whoever asks for more by looking at what's shown would ask again.
    const deadline = Date.now() + PAGE_ARRIVES_MS
    while (added && changes === before && Date.now() < deadline) await changesWithin(deadline - Date.now())
    // Or it's about a list that's gone. Once the first message is there, only that takes it away: the engine also
    // says no when something is missing further down.
    if (start === starts) reachedStart ||= reached_end
    if (!isBehind) shownBefore = null
    await changed()
  }
  const loadOlder = (count = PAGE) => loading ??= (centre === null ? load(count) : loadBeside('backward', count)).finally(() => { loading = null })

  /** For a list around a message. There the engine always says that a page added nothing, so only the messages tell. */
  const loadBeside = async (direction: PaginationDirection, count: number) => {
    const subscription = await followed.started
    let [before, start] = [came[direction], starts]
    const {reached_end} = await request(() => {
      [before, start] = [came[direction], starts]
      return timeline.paginate({subscription, direction, count})
    })
    const deadline = Date.now() + PAGE_ARRIVES_MS
    while (came[direction] === before && isOpen && Date.now() < deadline) await changesWithin(deadline - Date.now())
    if (reached_end && start === starts) {
      if (direction === 'backward') reachedStart = true
      else hasNewer = false
    }
    await changed()
  }
  let loadingNewer: Promise<void> | null = null
  const loadNewer = async (count = PAGE) => {
    if (hasNewer) await (loadingNewer ??= loadBeside('forward', count).finally(() => { loadingNewer = null }))
  }

  const getMissing = async (threadId: string) => {
    await followed.started
    for (let answers = 0; answers < MOST_ANSWERS && isOpen; answers++) {
      const before = pages
      const answer = await orCutOff(request(() => timeline.refreshThread({room_id: roomId, root_event_id: threadId, count: NEWEST_REPLIES})))
      if (!answer) return
      if (isCutOff) {
        isCutOff = false
        void changed()
      }
      const {added_reply: added, complete} = answer
      const isShown = () => added === null || items.some(item => item.event_id === added)
      const deadline = Date.now() + PAGE_ARRIVES_MS
      while (!isShown() && Date.now() < deadline) await changesWithin(deadline - Date.now())
      if (added !== null) finds++
      if (!complete) await loadOlder(NEWEST_REPLIES) // fills the gap that's left
      else {
        await loading?.catch(() => {})
        // Or it's complete because of a page whose messages can still be on their way. The server's next answer takes longer.
        if (pages === before) return
      }
    }
    throw new Error('Replies are still missing.')
  }
  const catchUp = () => {
    if (threadId === null || !isOpen) return
    if (!isBehind) {
      [isBehind, findsBefore, isWhole] = [true, finds, Promise.withResolvers()]
      // Whoever shows it has to see this even if it doesn't last.
      void changed(true)
    }
    // What this one is for may have come after the answer that's on its way.
    if (catchingUp) return void (onceMore = true)
    clearTimeout(nextTry)
    catchingUp = getMissing(threadId).then(() => {
      failures = 0
      if (onceMore) return
      // A page may have filled the gap, and then the engine finds nothing missing. Not compared once the page is
      // loaded: a receipt can pass for its messages.
      if (items.some(item => item.event_id && !item.is_own && shownBefore?.has(item.event_id) === false)) finds++
      shownBefore = null
      isBehind = false
      isWhole.resolve()
    }, () => {
      if (!isOpen) return
      const pause = Math.min(TRY_AGAIN_MS * 2 ** failures++, LONGEST_PAUSE_MS)
      nextTry = setTimeout(catchUp, Math.max(pause, (refusal?.until ?? 0) - Date.now()))
    }).then(() => {
      catchingUp = null
      if (onceMore) {
        onceMore = false
        catchUp()
      }
      if (isOpen) void changed()
    })
  }
  /** Whether anything new came with the new list. Not whether one from before is still there: an older page can have brought that
   *  already, together with what was left out. */
  const findLeftOut = async () => {
    while (isOpen && !idsIn(items).length) await changesWithin(LOOK_AGAIN_MS) // the newest can all be reactions
    await changed(true) // whoever shows it has to see that it's behind, also if somebody else asked first
    if (!isOpen) throw new Error('It was closed before anybody knew what’s missing.')
    const others = idsOfOthers()
    const known = others.findLastIndex(id => idsBefore?.has(id))
    ;[idsBefore, leftOut] = [null, null]
    void changed(true)
    return !others.length || known < others.length - 1
  }
  const close = () => {
    isOpen = false
    clearTimeout(nextTry)
    isWhole.resolve()
    waiting.forEach(resolve => resolve())
    followed.stop()
  }
  followed.started.catch(close) // whoever looks again opens another
  catchUp()

  return {
    items, changesWithin, threadOf: replies.threadOf, loadOlder, loadNewer, catchUp, close, opened: followed.started,
    putRight: () => {
      putRight(items)
      loads++ // as when a locked one goes because it turns out to be something that isn't listed
    },
    caughtUp: async () => { while (catchingUp) await catchingUp },
    whole: async () => {
      if (threadId === null) return idsBefore ? leftOut ??= findLeftOut() : false
      while (isBehind && isOpen) await isWhole.promise
      if (isBehind) throw new Error('It was closed before anybody knew what’s missing.')
      return finds > findsBefore
    },
    get reachedStart() { return reachedStart || isCutOff },
    get loads() { return loads },
    get finds() { return finds },
    get hasNewer() { return hasNewer },
    get isCutOff() { return isCutOff },
    get isBehind() { return isBehind || idsBefore !== null },
    get isHeldUp() { return isHeldUp },
  }
}
