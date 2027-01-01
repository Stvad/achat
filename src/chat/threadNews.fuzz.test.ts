import fc from 'fast-check'
import {expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import type {TimelineItemView, VectorDiff} from '@/engine/generated/protocol'
import {createAnswers, fuzz} from '@/fuzz.testing'
import {fakeNextEngine} from './bothEngines.testing'
import {applyDiffs} from './diffs'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'

// What's new in threads comes from four places that each know a part: what a room has loaded, what the
// engine would notify about, the server's list of threads, and how far somebody has read, here or on
// another device. Beside that stands a plain list of what everybody said and how far each thread was read.
// What a program says in passing isn't new, but it has to be counted wherever an answer may be hidden behind it.

const ME = '@me:x'
const THREADS = {a: ['$a1', '$a2'], b: ['$b1']}
type Room = keyof typeof THREADS
const ROOMS = ['a', 'b'] as const
/** Opening them closes all others, because achat keeps only so many open. */
const ELSEWHERE = ['c', 'd', 'e', 'f', 'g']
/** Each message is sent this much later than the one before. */
const PACE = 10
/** When this device began to show threads by themselves. */
const SINCE = 100

interface Said {
  id: string
  room: Room
  threadId: string | null
  mine: boolean
  at: number
  /** How far its time is off. */
  wrong: number
  /** A step is what a program says in passing. */
  kind: 'answer' | 'step'
  /** Can't be decrypted yet. */
  locked: boolean
  /** Whether it did when it came: an edit notifies nobody. */
  notifies: boolean
}
const room = fc.constantFrom<Room>('a', 'a', 'b')
const seldom = fc.nat(9).map(n => n === 9)
const sayingParts = {
  act: fc.constant('say' as const), room, thread: fc.constantFrom(0, 1, 1, 2), mine: fc.constantFrom(false, false, false, false, true),
  kind: fc.constantFrom('answer' as const, 'step' as const), locked: seldom, notifies: fc.boolean(),
  /** Whether what's said in passing can notify too, which it does only if somebody wants that. */
  alsoSteps: seldom,
  /** How wrong the clock of the sender's server is. */
  wrong: fc.constantFrom(0, 0, 0, 0, -25, 25),
}
const saying = fc.record(sayingParts)
type Saying = typeof saying extends fc.Arbitrary<infer T> ? T : never
const changing = fc.record({act: fc.constantFrom('remove' as const, 'edit' as const, 'unlock' as const), pick: fc.nat(20)})
const reading = fc.record({act: fc.constantFrom('readElsewhere' as const, 'readHere' as const), room, thread: fc.constantFrom(1, 2)})
const inRoom = fc.record({act: fc.constantFrom('markAllRead' as const, 'markAllRead' as const, 'readRoom' as const, 'readRoom' as const, 'list' as const, 'look' as const), room})
const loadOlder = fc.record({act: fc.constant('loadOlder' as const), count: fc.integer({min: 1, max: 8})})
const lists = fc.record({act: fc.constant('lists' as const), lag: fc.boolean()})
const wait = fc.record({act: fc.constantFrom('answerAll' as const, 'answerAll' as const, 'wait' as const, 'leave' as const)})
const step = fc.oneof(
  {weight: 6, arbitrary: saying},
  {weight: 3, arbitrary: changing},
  {weight: 2, arbitrary: reading},
  {weight: 2, arbitrary: loadOlder},
  {weight: 1, arbitrary: lists},
  {weight: 2, arbitrary: inRoom},
  {weight: 2, arbitrary: fc.record({act: fc.constant('connection' as const), on: fc.boolean(), keeps: fc.constantFrom(1, 2, 3, 100)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('answer' as const), pick: fc.nat(5), ok: fc.boolean()})},
  {weight: 3, arbitrary: wait},
)
type Step = (typeof step extends fc.Arbitrary<infer T> ? T : never)
  /** What came while this device was away, of which the next sync brings only the last. */
  | {act: 'away'; said: Saying[]; keeps: number}
  /** What's read here can't be told to the server for a while. */
  | {act: 'receipts'; arrive: boolean}

/** A homeserver, and the engine with what it has heard from it (matrix-rust-sdk, `event_cache/caches`, and Sable's `api/timeline.rs` and `inbox.rs`). */
const createWorld = (engineOf: typeof fakeEngine, mainRead: Record<Room, string | null>) => {
  const {later, answer, answerAll} = createAnswers()
  const all: Said[] = ROOMS.flatMap(room => THREADS[room].map((id, i) => ({id, room, threadId: null, mine: false, at: SINCE - (6 + i) * PACE, wrong: 0, kind: 'answer', locked: false, notifies: false})))
  const deleted = new Set<string>()
  const readUpTo = new Map<string, string>()
  const engineHas = new Set<string>()
  const engineReadUpTo = new Map<string, string>()
  /** All that the engine has heard of at some time. */
  const receipts = new Set<string>()
  /** What a sync has left out. */
  const skipped = new Set<string>()
  /** Everything a room has shown at some time, what of it could be read, what was a step the last time, and what it has shown as deleted. */
  const drawn = {ever: new Set<string>(), readable: new Set<string>(), steps: new Set<string>(), deleted: new Set<string>()}
  /** Replies that were marked read as if they were in the room. The server takes that for reading their threads, unless they're
   *  deleted: then nothing says any more that they were in one. */
  const readInRoom: string[] = []
  /** What was marked read in threads, since somebody looked last. */
  const marked: {threadId: string; id: string}[] = []
  /** By room, how much had been said when it was last counted what's new there, what could be read there by then, and whether a
   *  reply that only the server's list tells of can have been among them. */
  const counted = new Map<string, {upTo: number; readable: ReadonlySet<string>; isListedCounted(one: Said): boolean}>()
  let isOnline = true
  let receiptsArrive = true
  let pageSize = 1
  let subscriptions = 0
  const feeds = new Map<string, {subscription: number; items: TimelineItemView[]}>()
  /** What others did meanwhile, and what the engine knows but its lists don't show yet. */
  const [unheard, unshown]: (() => void)[][] = [[], []]
  let listsLag = false
  const indexOf = (id: string | undefined) => all.findIndex(one => one.id === id)
  const itemOf = ({id, threadId, mine, at, kind, locked}: Said): TimelineItemView => item(id, {
    event_id: id, is_own: mine, sender: mine ? ME : '@b:x', timestamp: at, thread_root: deleted.has(id) || locked ? null : threadId,
    content: deleted.has(id) ? {kind: 'redacted'} : locked ? {kind: 'unable_to_decrypt'} : {kind: 'message', msgtype: kind === 'step' ? 'notice' : 'text', body: id, html: null, edited: false},
  })
  const inThread = (threadId: string) => all.filter(one => one.threadId === threadId)
  const read = (threadId: string, id: string) => {
    if (indexOf(id) > indexOf(readUpTo.get(threadId))) readUpTo.set(threadId, id)
    sync()
  }

  /** Changes one of the engine's lists, unless it was closed before that. */
  const show = (place: string, diffsOf: (items: readonly TimelineItemView[]) => VectorDiff<TimelineItemView>[]) => {
    const feed = feeds.get(place)
    const act = () => {
      if (!feed || feeds.get(place) !== feed) return
      const diffs = diffsOf(feed.items)
      applyDiffs(feed.items, diffs)
      if (diffs.length) emit({type: 'timeline_diff', subscription: feed.subscription, diffs})
    }
    if (listsLag) unshown.push(act)
    else act()
  }

  const made = engineOf({
    account: {setReadReceipts: async () => null},
    notifications: {
      inbox: ({include_read}: {include_read: boolean}) => {
        const items = all.filter(({id, mine, threadId, notifies}) => engineHas.has(id) && !mine && threadId && notifies && !deleted.has(id))
          .filter(({threadId, at}) => include_read || at > (all[indexOf(engineReadUpTo.get(threadId!))]?.at ?? 0)).toSorted((one, other) => other.at - one.at)
          .map(one => ({room_id: one.room, event_id: one.id, thread_root: one.threadId, sender: '@b:x', ts: one.at, highlight: false}))
        return later(() => ({items, has_more: false}))
      },
    },
    timeline: {
      subscribeRoomList: async () => ({subscription: 0}),
      unsubscribe: async ({subscription}: {subscription: number}) => {
        feeds.forEach((feed, place) => feed.subscription === subscription && feeds.delete(place))
        return null
      },
      subscribe: async ({room_id, focus}: {room_id: Room; focus?: {root_event_id: string}}) => {
        const place = focus ? focus.root_event_id : room_id
        const there = all.filter(({id, room, threadId}) => (engineHas.has(id) || skipped.has(id)) && (focus ? threadId === place : room === place))
        const known = there.slice(there.findLastIndex(({id}) => skipped.has(id)) + 1) // nothing from before a gap
        const shown = focus ? known : known.slice(-3)
        feeds.set(place, {subscription: ++subscriptions, items: shown.map(itemOf)})
        return {subscription: subscriptions, items: shown.map(itemOf)}
      },
      // The replies that this brings aren't counted in their threads.
      paginate: ({subscription}: {subscription: number}) => {
        const count = pageSize
        return later(() => {
          const place = [...feeds].find(([, feed]) => feed.subscription === subscription)?.[0]
          const olderThan = ([first]: readonly TimelineItemView[]) => all.filter(({id, room}) => room === place && (engineHas.has(id) || skipped.has(id)) && indexOf(id) < (first ? indexOf(first.event_id!) : Infinity))
          if (place === undefined) return {reached_end: false, added: false}
          show(place, items => olderThan(items).slice(-count).toReversed().map(value => ({op: 'push_front', value: itemOf(value)})))
          return {reached_end: !olderThan(feeds.get(place)!.items).length, added: false}
        })
      },
      // Counted in the order of the server, among the replies that a sync has brought, also what can't be decrypted. Nothing
      // counts where only what was read last is known, and isn't among them.
      unreadDiagnostics: ({room_id, thread_roots}: {room_id: Room; thread_roots: string[]}) => {
        const [upTo, readable, had] = [all.length, new Set(drawn.readable), new Set(engineHas)]
        const inRoom = new Set(feeds.get(room_id)?.items.map(({event_id}) => event_id))
        const threads = thread_roots.map(root => {
          const has = inThread(root).filter(({id}) => engineHas.has(id))
          const last = has.findLastIndex(({id, mine}) => mine || receipts.has(id))
          const receipt = has[last]?.id ?? engineReadUpTo.get(root) ?? null
          const after = last < 0 ? [] : has.slice(last + 1).filter(({mine, id}) => !mine && !deleted.has(id))
          return {root_event_id: root, receipt_event_id: receipt, receipt_timestamp: all[indexOf(receipt ?? undefined)]?.at, unread: after.length, notifying: after.filter(({notifies}) => notifies).length, highlight: 0}
        })
        return later(() => {
          // Where the engine doesn't count, achat does. Where it does, it had to have it, or to count another that nothing else names.
          const isListedCounted = ({id, threadId}: Said) => {
            const thread = threads.find(({root_event_id}) => root_event_id === threadId)
            if (!thread?.receipt_event_id || had.has(id) || inRoom.has(id)) return true
            const isNamed = (one: Said) => had.has(one.id) && !one.mine && !deleted.has(one.id) && indexOf(one.id) > indexOf(thread.receipt_event_id!) && (one.notifies || readable.has(one.id))
            return inThread(threadId!).some(({wrong}) => wrong) || inThread(threadId!).filter(isNamed).length < thread.unread // a time can put one of them before what was read
          }
          counted.set(room_id, {upTo, readable, isListedCounted})
          return {main: {receipt_event_id: mainRead[room_id]}, threads}
        })
      },
      // Without what was deleted, as the server does it.
      listThreads: ({room_id}: {room_id: Room}) => later(() => {
        const roots = THREADS[room_id].flatMap(root => {
          const [replies, last] = [inThread(root).length, inThread(root).findLast(({id}) => !deleted.has(id))]
          return last ? [item(root, {event_id: root, thread_summary: {num_replies: replies, latest_event_id: last.id, latest_timestamp: last.at, latest_sender: last.mine ? ME : '@b:x'}})] : []
        })
        return {roots, next_batch: null}
      }),
      eventSource: ({event_id}: {event_id: string}) => {
        const {at, threadId} = all[indexOf(event_id)]
        return later(() => ({source: JSON.stringify({origin_server_ts: at, content: threadId ? {'m.relates_to': {rel_type: 'm.thread', event_id: threadId}} : {}})}))
          .catch(() => { throw new EngineError('timeline.event_source', '{"code":"unavailable"}') })
      },
      // What was read last in the room itself stays where it was, so that it's still known where reading in threads began.
      markRead: ({event_id, thread_root}: {event_id?: string; thread_root?: string}) => {
        if (!thread_root && all[indexOf(event_id)]?.threadId && !deleted.has(event_id!)) readInRoom.push(event_id!)
        if (thread_root) marked.push({threadId: thread_root, id: event_id!})
        return later(() => null).then(() => {
          if (!receiptsArrive) throw new EngineError('timeline.mark_read', '{"code":"unavailable"}')
          if (thread_root) read(thread_root, event_id!)
          return null
        })
      },
    },
  })

  const {engine, emit} = made
  /** What the engine hears. After too much at once, only the newest, and the room's list starts over. */
  const sync = (keeps = Infinity) => {
    if (!isOnline) return
    unheard.splice(0).forEach(act => act())
    let news = false
    for (const room of ROOMS) {
      const missing = all.filter(({id, room: of}) => of === room && !engineHas.has(id))
      const brought = missing.slice(-keeps).filter(({id}) => !skipped.has(id))
      const isGap = brought.length < missing.filter(({id}) => !skipped.has(id)).length
      missing.filter(one => !brought.includes(one)).forEach(({id}) => skipped.add(id))
      for (const one of brought) {
        engineHas.add(one.id)
        news ||= one.notifies && !one.mine && one.threadId !== null
      }
      for (const place of [room, ...THREADS[room]]) {
        const values = brought.filter(({threadId}) => place === room || threadId === place)
        if (values.length) show(place, () => (isGap && place === room ? [{op: 'reset', values: values.map(itemOf)}] : values.map(value => ({op: 'push_back', value: itemOf(value)}))))
      }
    }
    readUpTo.forEach((id, threadId) => {
      engineReadUpTo.set(threadId, id)
      receipts.add(id)
    })
    if (news) emit({type: 'inbox_changed'})
  }
  /** Somebody changes a message, which the engine hears once it's online. */
  const change = (one: Said, act: () => void) => {
    unheard.push(() => {
      act()
      for (const place of [one.room, one.threadId]) if (place !== null) show(place, items => items.flatMap(({event_id}, index) => (event_id === one.id ? [{op: 'set', index, value: itemOf(one)}] : [])))
      if (engineHas.has(one.id)) emit({type: 'inbox_changed'})
    })
    sync()
  }
  return {
    engine, emit, answer, answerAll, all,
    /** The next engine reads what notified again before it tells of it. */
    hasTold: () => !('isReading' in made) || !(made as ReturnType<typeof fakeNextEngine>).isReading(),
    readUpTo, deleted, engineHas, engineReadUpTo, drawn, counted, marked, readInRoom, read, sync, inThread, indexOf,
    draw: (room: Room) => feeds.get(room)?.items.forEach(({event_id: id, content}) => {
      drawn.ever.add(id!)
      if (content.kind === 'message') {
        drawn.readable.add(id!)
        drawn.steps[content.msgtype === 'notice' ? 'add' : 'delete'](id!)
      }
      if (content.kind === 'redacted') drawn.deleted.add(id!)
    }),
    /** What a room has loaded now, up to the newest message. */
    loaded: (room: Room) => (feeds.get(room)?.items ?? []).map(({event_id}) => all[indexOf(event_id!)]),
    shownLocked: (room: Room) => new Set((feeds.get(room)?.items ?? []).filter(({content}) => content.kind === 'unable_to_decrypt').map(({event_id}) => event_id!)),
    pageOf: (count: number) => { pageSize = count },
    listsLag: (lag: boolean) => {
      listsLag = lag
      if (!lag) unshown.splice(0).forEach(act => act())
    },
    receiptsArrive: (arrive: boolean) => { receiptsArrive = arrive },
    connect: (on: boolean, keeps: number) => {
      isOnline = on
      sync(keeps)
    },
    remove: (one: Said) => change(one, () => deleted.add(one.id)),
    edit: (one: Said) => change(one, () => { one.kind = 'answer' }),
    unlock: (one: Said) => change(one, () => { one.locked = false }),
  }
}

/** Its replies needn't notify, so achat can't be sure that it has heard of the newest one. */
const QUIET: Room = 'b'
const summary = (id: Room) => ({
  room_id: id, display_name: id, display_avatar_url: null, state: 'joined', room_kind: 'room', is_direct: false, direct_targets: [], tags: [], encrypted: true, unread: 0,
  counts: {unread: 0, notifying: 0, highlight: 0, marked: false}, notification: {room: null, default: id === QUIET ? 'mentions' : 'all'}, latest_event: null,
})

interface Story {
  /** Whether it's the engine that achat follows instead of asking it (./bothEngines.ts). */
  isNext: boolean
  before: Saying[]
  signedInNow: boolean
  /** Which of its messages was read last in the room itself. */
  mainRead: Record<Room, number | null>
  steps: Step[]
  /** Whether anybody looks at the rooms after that, or it's only counted again now and then. */
  looks: boolean
}
/** With `isQuick`, everything is answered at once. */
const play = async ({isNext, before, signedInNow, mainRead, steps, looks}: Story, isQuick: boolean) => {
  vi.useFakeTimers()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    localStorage.clear()
    localStorage.setItem('achat.threads', JSON.stringify({deviceId: 'D', at: SINCE}))
    const say = ({room, thread, mine, notifies, wrong, kind, locked, alsoSteps}: Saying) => {
      const id = `$${world.all.length + 1}`
      clock += PACE
      world.all.push({id, room, threadId: THREADS[room][thread - 1] ?? null, mine, at: clock + wrong, wrong, kind, locked, notifies: notifies && (kind === 'answer' || alsoSteps)})
    }
    let clock = SINCE - 4 * PACE
    const replies = () => world.all.filter(({threadId}) => threadId !== null)
    const readIn = {a: null as string | null, b: null as string | null}
    const world = createWorld(isNext ? fakeNextEngine : fakeEngine, readIn)
    before.forEach(say)
    ROOMS.forEach(room => { readIn[room] = world.all.filter(one => one.room === room)[mainRead[room] ?? -1]?.id ?? null })
    world.sync(signedInNow ? 3 : Infinity)
    /** The last that was marked read here. An earlier try can have failed, and then the server decides. */
    const readHere = new Map<string, string>()
    /** By room, when all of it was marked as read last: how much had been counted, and what showed there as undecryptable. */
    const pressed = new Map<string, {upTo: number; locked: ReadonlySet<string>; isListedCounted(one: Said): boolean}>()
    const press = (room: Room) => {
      const [then, before] = [world.counted.get(room), pressed.get(room)]
      // The press before may still wait to hear which thread one is in.
      const locked = new Set([...before?.locked ?? [], ...world.shownLocked(room)])
      pressed.set(room, {upTo: then?.upTo ?? 0, locked, isListedCounted: then?.isListedCounted ?? (() => true)})
      chat.threads.markAllRead(room).catch(() => {})
    }
    const settle = async () => {
      await vi.advanceTimersByTimeAsync(0)
      for (const {threadId, id} of world.marked.splice(0)) {
        if (world.indexOf(id) <= world.indexOf(readHere.get(threadId))) continue // told again of what was read here before
        const said = world.inThread(threadId)
        const {upTo, locked, isListedCounted} = pressed.get(said[0].room) ?? {upTo: Infinity, locked: new Set(), isListedCounted: () => true}
        const answered = said.findLastIndex(({mine}) => mine) // the server takes that for having read what came before
        const isUntold = (one: Said) => !one.mine && said.indexOf(one) > answered && !locked.has(one.id) && !world.deleted.has(one.id) && ((world.engineHas.has(one.id) && world.indexOf(one.id) >= upTo) || (one.id === id && !isListedCounted(one)))
        expect(said.slice(0, said.findIndex(one => one.id === id) + 1).filter(isUntold), 'what came after counting stays new').toEqual([])
        readHere.set(threadId, id)
      }
    }

    const chat = createEngineChat(world.engine, {userId: ME, deviceId: 'D'})
    world.emit({type: 'room_list_diff', subscription: 0, diffs: [{op: 'reset', values: ROOMS.map(summary)}]})
    /** What a room's preview shows: the newest that the engine has, in a thread or not. */
    const newestIn = (room: Room) => world.all.findLast(one => one.room === room && world.engineHas.has(one.id) && !world.deleted.has(one.id))
    const list = (unreadInRoom: number) => world.emit({type: 'room_list_diff', subscription: 0, diffs: [{op: 'reset', values: ROOMS.map(room => {
      const newest = newestIn(room)
      return {...summary(room), unread: unreadInRoom, latest_event: newest ? {event_id: newest.id, own: newest.mine, kind: 'text', body: newest.id, timestamp: newest.at} : null}
    })}]})
    /** The engine lists the rooms again when what they show changes, and not when achat learns more of it. */
    let listedNewest = ''
    const listIfChanged = () => {
      const newest = JSON.stringify(ROOMS.map(newestIn))
      if (newest !== listedNewest) list(0)
      listedNewest = newest
      return chat.rooms().map(({newOnlyInThreads}) => newOnlyInThreads)
    }
    let shown: Room | null = 'a'
    /** Until the server has heard what was read here, nothing else tells the order of what the room hasn't shown, and some are wrong. */
    const hasOnlyTimes = (threadId: string) => readHere.has(threadId) && world.inThread(threadId).some(({wrong}) => wrong) && !world.inThread(threadId).every(({id}) => world.drawn.ever.has(id))
    /** Whether the engine's word for how far it was read can be told from one that's older than what was read here. If it's another
     *  message, only the times say so, and one that was wrong hides what came after (issue #107). */
    const isHeard = (threadId: string) => {
      const here = world.all[world.indexOf(readHere.get(threadId))]
      const receipt = world.inThread(threadId).findLast(({id, mine}) => world.engineHas.has(id) && (mine || id === world.engineReadUpTo.get(threadId)))
      return !!receipt && (receipt.id === here.id || (receipt.at > here.at && world.indexOf(receipt.id) > world.indexOf(here.id)))
    }
    /** What was read or written last on another device isn't here, so the engine can't tell what came before it. */
    const isReadBeyond = (threadId: string) => {
      const last = world.inThread(threadId).findLast(({id, mine}) => mine || id === world.readUpTo.get(threadId))
      return last !== undefined && !world.engineHas.has(last.id)
    }
    /** Since the last recount. When the order comes to light with older messages, nothing is counted before the next one. */
    const unordered = new Set<string>()
    /** It looks at every room that's open, drawn or not. */
    const recount = async (ms = 10_000) => {
      ROOMS.forEach(world.draw)
      await vi.advanceTimersByTimeAsync(ms)
    }
    const draw = async () => {
      await settle()
      if (shown === null) return
      for (let i = 0; i < 2; i++) { // the first time only opens it
        chat.messages(shown)
        await settle()
      }
      world.draw(shown)
    }
    await draw()

    clock = SINCE + 10 * PACE
    for (const now of steps) {
      if (now.act === 'say') {
        say(now)
        world.sync()
      } else if (now.act === 'away') {
        world.connect(false, 0)
        now.said.forEach(say)
        world.connect(true, now.keeps)
      } else if (now.act === 'receipts') world.receiptsArrive(now.arrive)
      else if (now.act === 'remove' || now.act === 'edit' || now.act === 'unlock') {
        const all = replies()
        const one = all[now.pick % all.length]
        if (one !== undefined && !world.deleted.has(one.id)) world[now.act](one)
      } else if (now.act === 'readElsewhere') {
        const threadId = THREADS[now.room][now.thread - 1]
        const last = threadId && world.inThread(threadId).at(-1)
        if (last) world.read(threadId, last.id)
      } else if (now.act === 'readHere') {
        const threadId = THREADS[now.room][now.thread - 1]
        if (!threadId) continue
        shown = now.room // it opens over its room
        await draw()
        const only = chat.threads.in(now.room, threadId)
        only.messages(now.room)
        await settle()
        const last = only.messages(now.room).at(-1)?.eventId
        pressed.delete(now.room)
        only.reading.markRead(now.room).catch(() => {})
        if (last) readHere.set(threadId, last)
      } else if (now.act === 'markAllRead') {
        for (const threadId of THREADS[now.room as Room]) {
          if (!world.inThread(threadId).some(({id}) => world.deleted.has(id)) && chat.threads.unread(now.room, threadId) > 0) expect(chat.threads.news(now.room).map(one => one.threadId), 'whatever shows as new can be marked').toContain(threadId)
        }
        // A count takes two answers. If the second fails, nothing was counted, though the engine has said what's new.
        if (chat.threads.settled()) for (const {threadId, eventId} of chat.threads.news(now.room) as unknown as {threadId: string; eventId: string}[]) {
          const said = world.inThread(threadId)
          if (said.every(({id}) => world.drawn.ever.has(id))) expect(world.indexOf(eventId), 'nothing is left that was counted').toBeGreaterThanOrEqual(world.indexOf(said.findLast(({id, mine}) => !mine && !world.deleted.has(id) && world.counted.get(now.room)!.readable.has(id))?.id))
        }
        press(now.room)
      } else if (now.act === 'readRoom') {
        shown = now.room
        await draw()
        chat.reading.markRead(now.room).catch(() => {})
      } else if (now.act === 'list') chat.threads.list(now.room).catch(() => {})
      else if (now.act === 'look') shown = now.room
      else if (now.act === 'leave') {
        shown = null
        ELSEWHERE.forEach(room => chat.messages(room))
      } else if (now.act === 'loadOlder') {
        world.pageOf(now.count)
        if (shown) chat.history.loadOlder(shown).catch(() => {})
      } else if (now.act === 'lists') world.listsLag(now.lag)
      else if (now.act === 'connection') world.connect(now.on, now.keeps)
      else if (now.act === 'answer') world.answer(now.pick, now.ok)
      else if (now.act === 'answerAll') await world.answerAll(settle)
      else {
        await recount()
        unordered.clear()
      }
      listIfChanged()
      await draw()
      if (isQuick) await world.answerAll(settle)
      ROOMS.flatMap(room => THREADS[room]).filter(hasOnlyTimes).forEach(threadId => unordered.add(threadId))
      if (chat.threads.settled()) for (const room of ROOMS) for (const threadId of THREADS[room]) {
        if (unordered.has(threadId) || isReadBeyond(threadId)) continue
        const afterHere = world.inThread(threadId).filter(({id, mine}) => !mine && world.indexOf(id) > world.indexOf(readHere.get(threadId)))
        expect(chat.threads.unread(room, threadId), 'what was read here isn’t new, whatever the server says').toBeLessThanOrEqual(afterHere.length)
        const notSteps = afterHere.filter(({kind, notifies}) => kind === 'answer' || notifies)
        if (!chat.threads.mayBeFewer(room, threadId)) expect(chat.threads.unread(room, threadId), 'a step is in the number').toBeLessThanOrEqual(notSteps.length)
        // Notifications of threads without news are taken down then.
        const waits = world.inThread(threadId).some(({id, mine, notifies, at}) => {
          const isRead = [world.readUpTo, readHere].some(by => world.indexOf(by.get(threadId)) >= world.indexOf(id)) || world.inThread(threadId).some(one => one.mine && world.indexOf(one.id) > world.indexOf(id))
          return !mine && notifies && !isRead && at > SINCE && world.engineHas.has(id) && !world.deleted.has(id)
        })
        if (waits && world.hasTold()) expect(chat.threads.news(room).find(one => one.threadId === threadId)?.notifying, `it says that all in ${threadId} is counted`).toBeGreaterThan(0)
      }
    }

    world.listsLag(false)
    world.connect(true, 100)
    for (let i = 0; i < 4; i++) {
      if (looks) for (shown of ROOMS) await draw()
      await world.answerAll(settle)
      await recount(i ? 10_000 : 300_000) // first, the longest that achat waits to ask again
    }
    await world.answerAll(settle)

    const check = (listWasOpened: boolean) => {
      const before = listIfChanged()
      list(0)
      expect(chat.rooms().map(({newOnlyInThreads}) => newOnlyInThreads), 'it was listed before all was known').toEqual(before)
      list(1)
      for (const room of ROOMS) expect(chat.room(room)!.newOnlyInThreads, `something in ${room} itself is new`).toBe(0)
      list(0)
      const canTell = (room: Room, newest: Said) => room !== QUIET || newest.mine || world.loaded(room).includes(newest) || newest.id === readIn[room]
      for (const room of ROOMS) {
        const newest = newestIn(room)
        if (newest && !canTell(room, newest)) continue
        if (!newest || newest.threadId === null || newest.mine) expect(chat.room(room)!.newOnlyInThreads, `the preview of ${room} isn’t new`).toBe(chat.threads.unread(room))
      }
      for (const room of ROOMS) for (const threadId of THREADS[room]) {
        const said = world.inThread(threadId)
        // Nobody tells achat of these.
        const gone = said.filter(({id}) => world.deleted.has(id) && !world.drawn.deleted.has(id))
        if (listWasOpened ? gone.some(({id}) => world.drawn.ever.has(id)) : gone.length) continue
        const serverReadUpTo = said.findLastIndex(({id, mine}) => mine || id === world.readUpTo.get(threadId))
        const lastRead = Math.max(serverReadUpTo, said.findIndex(({id}) => id === readHere.get(threadId)))
        if ((hasOnlyTimes(threadId) && !isHeard(threadId)) || isReadBeyond(threadId)) continue
        const beginning = world.all[world.indexOf(readIn[room] ?? undefined)]
        const since = Math.min(SINCE, beginning?.at ?? SINCE)
        const fresh = said.filter(({id, mine, at}, i) => !mine && !world.deleted.has(id) && i > lastRead && (serverReadUpTo >= 0 || at > since))
        const loaded = world.loaded(room)
        const notifies = (one: Said) => one.notifies && world.engineHas.has(one.id)
        // In a thread that was read once, the engine counts, and it doesn't hear of what a sync has left out (issue #186). In any
        // other, the server tells only of the last one, and of the rest those are known that the room has shown or that notify.
        const last = listWasOpened || looks ? said.findLast(({id}) => !world.deleted.has(id)) : null
        const isKnown = (one: Said) => {
          if (notifies(one)) return true
          if (!looks && !loaded.length) return false // nobody tells what else comes in a room that isn't open
          // After what was read only here, the engine doesn't count.
          if (serverReadUpTo >= 0 && lastRead === serverReadUpTo) return world.engineHas.has(one.id) && !one.locked // nothing says yet that it's in this thread
          return world.drawn.readable.has(one.id) || (one === last && (listWasOpened || !world.drawn.ever.has(one.id)))
        }
        const known = fresh.filter(isKnown)
        const answers = fresh.filter(one => one.kind === 'answer' || notifies(one))
        const news = chat.threads.news(room).find(one => one.threadId === threadId)
        const why = `${threadId}: ${JSON.stringify({news, fresh, known: known.length, lastRead: said[lastRead]?.id})}`
        const unread = chat.threads.unread(room, threadId)
        // Only the list of the room tells that a step has become an answer.
        expect(unread, why).toBeGreaterThanOrEqual(known.filter(one => answers.includes(one) && (serverReadUpTo >= 0 || !world.drawn.steps.has(one.id))).length)

        // Where a thread was never read, there's only a time to go by. It can be wrong of the reply, or of the first that the room has loaded.
        const isLater = ({at, wrong}: Said) => serverReadUpTo >= 0 || at - wrong > (since < SINCE ? since - beginning.wrong : SINCE)
        const isTimeWrong = serverReadUpTo < 0 && loaded[0]?.at <= since && isLater(loaded[0])
        if (!isTimeWrong && known.length && answers.some(isLater)) expect(unread, `an answer is hidden in ${why}`).toBeGreaterThan(0)

        const isLocked = ({id, locked}: Said) => locked && !world.deleted.has(id)
        const readAt = loaded.indexOf(said[lastRead])
        // If what was read last isn't loaded, some may be missing after it, though a wrong clock can say that the list goes back further.
        const goesBack = lastRead < 0 && (loaded.some(({id}) => id === threadId) || loaded[0]?.at <= since)
        const canAllBeRead = readAt >= 0 ? !loaded.slice(readAt).some(isLocked) : goesBack && !loaded.some(one => isLocked(one) && one.at > since)
        const mayBeFewer = chat.threads.mayBeFewer(room, threadId)
        if (canAllBeRead && fresh.every(one => loaded.includes(one))) {
          expect(unread, `nothing can be missing in ${why}`).toBeLessThanOrEqual(answers.length)
          expect(mayBeFewer, `so there’s a number for ${why}`).toBe(false)
        }
        if (!mayBeFewer) expect(unread, `a step is in the number for ${why}`).toBeLessThanOrEqual(answers.length)
        expect(unread, why).toBeLessThanOrEqual(fresh.length)
        expect(news?.notifying ?? 0, why).toBe(fresh.filter(notifies).length)
        const newest = newestIn(room)
        if (newest?.threadId !== threadId) continue
        const {newOnlyInThreads} = chat.room(room)!
        // Nothing comes after it, so if anything in its thread is new, it is too, whatever its time says.
        if (!fresh.length && canTell(room, newest)) expect(newOnlyInThreads, `the preview isn’t new in ${why}`).toBe(chat.threads.unread(room))
        const isAnswer = fresh.includes(newest) && newest.kind === 'answer' && !world.drawn.steps.has(newest.id) // as above
        // The engine's list shows nothing that can't be read, and a reply that was read as if it were in the room counts as read.
        const isHeardOf = room === QUIET ? !newest.locked && newest.id !== readIn[room] : known.includes(newest) && notifies(newest)
        if (isAnswer && isHeardOf) expect(newOnlyInThreads, `the preview is new in ${why}`).toBe(0)
      }
    }
    expect(world.readInRoom, 'reading a room reads nothing in its threads').toEqual([])
    expect(chat.threads.settled()).toBe(true)
    check(false)
    // Somebody opens the list of threads.
    for (const room of ROOMS) chat.threads.list(room).catch(() => {})
    await world.answerAll(settle)
    check(true)
    // Somebody marks all of it as read, more than once if the clocks are wrong and the room hasn't shown the replies.
    world.receiptsArrive(true)
    const threads = ROOMS.flatMap(room => THREADS[room].map(threadId => ({room, threadId})))
    const isUnread = ({room, threadId}: {room: Room; threadId: string}) => chat.threads.unread(room, threadId) > 0
    // Nothing tells which thread one belongs to that can't be decrypted, so it can't be marked. And after marking one that a
    // sync has left out, the engine can't tell what came before it.
    const stayNew = () => threads.filter(isUnread).filter(({threadId}) => !isReadBeyond(threadId) && !world.inThread(threadId).some(({id, locked}) => locked && !world.deleted.has(id)))
    const most = Math.max(...threads.map(({threadId}) => world.inThread(threadId).length))
    for (let i = 0; i < most && stayNew().length; i++) {
      // Nothing else is said any more, so once is enough where the times are right, and achat has heard of what was deleted.
      if (i) expect(stayNew().filter(({threadId}) => !world.inThread(threadId).some(({id, wrong}) => wrong || (world.deleted.has(id) && !world.drawn.deleted.has(id)))), 'are new after they were marked as read').toEqual([])
      ROOMS.forEach(press)
      await world.answerAll(settle)
      await recount()
      await world.answerAll(settle)
    }
    expect(stayNew(), 'stay new, however often they’re marked as read').toEqual([])
    chat.dispose()
  } finally {
    warn.mockRestore()
    vi.useRealTimers()
  }
}

const readUpTo = fc.option(fc.nat(6))
fuzz('what’s new in a thread is what others said there after what was read last, here or elsewhere', 100, fc.asyncProperty(fc.record({
  before: fc.array(saying, {maxLength: 7}), signedInNow: fc.boolean(), mainRead: fc.record({a: readUpTo, b: readUpTo}), steps: fc.array(step, {maxLength: 40}), looks: fc.boolean(), isNext: fc.boolean(),
}), story => play(story, false)))

/** Nearly all in one thread, and more of what can come between an answer and what's counted. */
const passing = fc.record({
  ...sayingParts, room: fc.constant('a' as const), thread: fc.constantFrom(0, 1, 1, 1, 1, 2), kind: fc.constantFrom('answer' as const, 'step' as const, 'step' as const),
  locked: fc.constantFrom(false, false, false, true), alsoSteps: fc.constantFrom(false, false, true),
})
fuzz('no answer is hidden behind what a program says in passing', 200, fc.asyncProperty(fc.record({
  before: fc.array(passing, {maxLength: 6}), signedInNow: fc.boolean(), mainRead: fc.record({a: readUpTo, b: fc.constant(null)}),
  steps: fc.array(fc.oneof(
    {weight: 5, arbitrary: passing}, {weight: 2, arbitrary: changing}, {weight: 2, arbitrary: reading}, {weight: 1, arbitrary: inRoom}, {weight: 3, arbitrary: loadOlder},
    {weight: 1, arbitrary: lists}, {weight: 1, arbitrary: wait},
    {weight: 3, arbitrary: fc.record({act: fc.constant('away' as const), said: fc.array(passing, {minLength: 1, maxLength: 4}), keeps: fc.constantFrom(1, 2)})},
    {weight: 1, arbitrary: fc.record({act: fc.constant('receipts' as const), arrive: fc.boolean()})},
  ), {maxLength: 10}), looks: fc.boolean(), isNext: fc.boolean(),
}), story => play(story, true)))

/** In the thread of a room that nobody opens. What's known of it notifies, or is the last that the server lists. */
const unseen = fc.record({
  ...sayingParts, room: fc.constant('b' as const), thread: fc.constantFrom(0, 1, 1, 1), kind: fc.constant('answer' as const), locked: fc.constant(false),
  notifies: fc.constantFrom(true, true, true, false), wrong: fc.constantFrom(0, 25, -25),
})
const inB = fc.constant('b' as const)
fuzz('a room can be marked as read without opening it, whatever the clocks say', 100, fc.asyncProperty(fc.record({
  before: fc.array(unseen, {maxLength: 4}), signedInNow: fc.boolean(), mainRead: fc.record({a: fc.constant(null), b: readUpTo}),
  steps: fc.array(fc.oneof(
    {weight: 5, arbitrary: unseen}, {weight: 1, arbitrary: fc.record({act: fc.constant('markAllRead' as const), room: inB})},
    {weight: 1, arbitrary: fc.record({act: fc.constant('readElsewhere' as const), room: inB, thread: fc.constant(1)})},
    {weight: 1, arbitrary: fc.record({act: fc.constant('answer' as const), pick: fc.nat(5), ok: fc.boolean()})}, {weight: 1, arbitrary: wait},
  ), {maxLength: 8}), looks: fc.constant(false), isNext: fc.boolean(),
}), story => play(story, false)))

it('can be marked as read again when the server didn’t hear of it, though an older reply looks as if it hadn’t been read (issue #429)', () => play({"before":[{"act":"say","room":"a","thread":2,"mine":false,"kind":"answer","locked":false,"notifies":false,"alsoSteps":false,"wrong":0},{"act":"say","room":"a","thread":1,"mine":false,"kind":"answer","locked":false,"notifies":false,"alsoSteps":false,"wrong":0}],"signedInNow":false,"mainRead":{"a":0,"b":null},"steps":[{"act":"leave"},{"act":"say","room":"a","thread":2,"mine":true,"kind":"answer","locked":false,"notifies":false,"alsoSteps":false,"wrong":0},{"act":"say","room":"a","thread":2,"mine":false,"kind":"answer","locked":false,"notifies":false,"alsoSteps":false,"wrong":-25},{"act":"answerAll"},{"act":"markAllRead","room":"a"},{"act":"answer","pick":2,"ok":false}],"looks":false} as never, false))

it('keeps what was read in a thread when the room is marked as read before that was counted', () => play({"before":[],"signedInNow":false,"mainRead":{"a":null,"b":null},"steps":[{"act":"say","room":"a","thread":1,"mine":false,"kind":"answer","locked":false,"notifies":false,"alsoSteps":false,"wrong":0},{"act":"answerAll"},{"act":"say","room":"a","thread":1,"mine":false,"kind":"answer","locked":false,"notifies":false,"alsoSteps":false,"wrong":0},{"act":"readHere","room":"a","thread":1},{"act":"markAllRead","room":"a"},{"act":"answerAll"}],"looks":false} as never, false))
