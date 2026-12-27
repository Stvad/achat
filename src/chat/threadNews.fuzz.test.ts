import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {createAnswers, fuzz} from '@/fuzz.testing'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'

// What's new in threads comes from four places that each know a part: what a room has loaded, what the
// engine would notify about, the server's list of threads, and how far somebody has read, here or on
// another device. Beside that stands a plain list of what everybody said and how far each thread was read.

const ME = '@me:x'
const THREADS = {a: ['$a1', '$a2'], b: ['$b1']}
type Room = keyof typeof THREADS
const ROOMS = ['a', 'b'] as const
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
  notifies: boolean
}
const room = fc.constantFrom<Room>('a', 'a', 'b')
const saying = fc.record({
  act: fc.constant('say' as const), room, thread: fc.constantFrom(0, 1, 1, 2), mine: fc.constantFrom(false, false, false, false, true), notifies: fc.boolean(),
  /** How wrong the clock of the sender's server is. */
  wrong: fc.constantFrom(0, 0, 0, 0, -25, 25),
})
const step = fc.oneof(
  {weight: 6, arbitrary: saying},
  {weight: 1, arbitrary: fc.record({act: fc.constant('remove' as const), pick: fc.nat(20)})},
  {weight: 2, arbitrary: fc.record({act: fc.constantFrom('readElsewhere' as const, 'readHere' as const), room, thread: fc.constantFrom(1, 2)})},
  {weight: 2, arbitrary: fc.record({act: fc.constantFrom('markAllRead' as const, 'markAllRead' as const, 'list' as const, 'look' as const), room})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('connection' as const), on: fc.boolean(), keeps: fc.constantFrom(1, 2, 3, 100)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('answer' as const), pick: fc.nat(5), ok: fc.boolean()})},
  {weight: 3, arbitrary: fc.record({act: fc.constantFrom('answerAll' as const, 'answerAll' as const, 'wait' as const)})},
)

/** A homeserver, and the engine with what it has heard from it (matrix-rust-sdk, `event_cache/caches`, and Sable's `api/timeline.rs` and `inbox.rs`). */
const createWorld = (mainRead: Record<Room, string | null>) => {
  const {later, answer, answerAll} = createAnswers()
  const all: Said[] = []
  const deleted = new Set<string>()
  const readUpTo = new Map<string, string>()
  const engineHas = new Set<string>()
  const engineReadUpTo = new Map<string, string>()
  /** Everything a room has shown at some time, and what it has shown as deleted. */
  const drawn = {ever: new Set<string>(), deleted: new Set<string>()}
  const failedOnce = new Set<string>()
  let isOnline = true
  let subscriptions = 0
  const feeds = new Map<string, {subscription: number; ids: string[]}>()
  const indexOf = (id: string | undefined) => all.findIndex(one => one.id === id)
  const itemOf = ({id, threadId, mine, at}: Said): TimelineItemView => item(id, {
    event_id: id, is_own: mine, sender: mine ? ME : '@b:x', timestamp: at, thread_root: deleted.has(id) ? null : threadId, ...(deleted.has(id) && {content: {kind: 'redacted'}}),
  })
  const inThread = (threadId: string) => all.filter(one => one.threadId === threadId)
  const read = (threadId: string, id: string) => {
    if (indexOf(id) > indexOf(readUpTo.get(threadId))) readUpTo.set(threadId, id)
    sync()
  }

  const {engine, emit} = fakeEngine({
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
      subscribeRoomList: async () => ({subscription: 0}), unsubscribe: async () => null,
      subscribe: async ({room_id, focus}: {room_id: Room; focus?: {root_event_id: string}}) => {
        const place = focus ? focus.root_event_id : room_id
        const known = all.filter(({id, room, threadId}) => engineHas.has(id) && (focus ? threadId === place : room === place))
        const shown = focus ? known : known.slice(-3)
        const feed = {subscription: ++subscriptions, ids: shown.map(({id}) => id)}
        feeds.set(place, feed)
        return {subscription: feed.subscription, items: shown.map(itemOf)}
      },
      // Counted in the order of the server, among the replies that a sync has brought.
      unreadDiagnostics: ({room_id, thread_roots}: {room_id: Room; thread_roots: string[]}) => {
        const threads = thread_roots.map(root => {
          const has = inThread(root).filter(({id}) => engineHas.has(id))
          const last = has.findLastIndex(({id, mine}) => mine || id === engineReadUpTo.get(root))
          const receipt = has[last]?.id ?? engineReadUpTo.get(root) ?? null
          const after = receipt === null ? [] : has.slice(last + 1).filter(({mine, id}) => !mine && !deleted.has(id))
          return {root_event_id: root, receipt_event_id: receipt, receipt_timestamp: all[indexOf(receipt ?? undefined)]?.at, unread: after.length, notifying: after.filter(({notifies}) => notifies).length, highlight: 0}
        })
        return later(() => ({main: {receipt_event_id: mainRead[room_id]}, threads}))
      },
      // Without what was deleted, as the server does it.
      listThreads: ({room_id}: {room_id: Room}) => later(() => {
        const roots = THREADS[room_id].flatMap(root => {
          const [replies, last] = [inThread(root).length, inThread(root).findLast(({id}) => !deleted.has(id))]
          return last ? [item(root, {event_id: root, thread_summary: {num_replies: replies, latest_event_id: last.id, latest_timestamp: last.at, latest_sender: last.mine ? ME : '@b:x'}})] : []
        })
        return {roots, next_batch: null}
      }),
      // Fails at most once, because achat asks a second time and then not before something new comes.
      eventSource: ({event_id}: {event_id: string}) => {
        const say = () => ({source: JSON.stringify({origin_server_ts: all[indexOf(event_id)].at})})
        return later(say).catch((error: unknown) => {
          if (failedOnce.has(event_id)) return say()
          failedOnce.add(event_id)
          throw error
        })
      },
      markRead: ({event_id, thread_root}: {event_id: string; thread_root?: string}) => later(() => {
        if (thread_root) read(thread_root, event_id)
        return null
      }),
    },
  })

  /** What the engine hears. After too much at once, only the newest, and the room's list starts over. */
  const sync = (keeps = Infinity) => {
    if (!isOnline) return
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
        const feed = feeds.get(place)
        const values = brought.filter(({threadId}) => place === room || threadId === place)
        if (!feed || !values.length) continue
        const startsOver = isGap && place === room
        feed.ids = [...(startsOver ? [] : feed.ids), ...values.map(({id}) => id)]
        emit({type: 'timeline_diff', subscription: feed.subscription, diffs: startsOver ? [{op: 'reset', values: values.map(itemOf)}] : values.map(value => ({op: 'push_back', value: itemOf(value)}))})
      }
    }
    readUpTo.forEach((id, threadId) => engineReadUpTo.set(threadId, id))
    if (news) emit({type: 'inbox_changed'})
  }
  const skipped = new Set<string>()
  return {
    engine, emit, answer, answerAll, all, readUpTo, deleted, engineHas, drawn, read, sync, inThread, indexOf,
    draw: (room: Room) => feeds.get(room)?.ids.forEach(id => {
      drawn.ever.add(id)
      if (deleted.has(id)) drawn.deleted.add(id)
    }),
    connect: (on: boolean, keeps: number) => {
      isOnline = on
      sync(keeps)
    },
    remove: (one: Said) => {
      deleted.add(one.id)
      feeds.forEach(({subscription, ids}) => ids.includes(one.id) && emit({type: 'timeline_diff', subscription, diffs: [{op: 'set', index: ids.indexOf(one.id), value: itemOf(one)}]}))
      if (engineHas.has(one.id)) emit({type: 'inbox_changed'})
    },
  }
}

const summary = (id: Room) => ({
  room_id: id, display_name: id, display_avatar_url: null, state: 'joined', room_kind: 'room', is_direct: false, direct_targets: [], tags: [], encrypted: true, unread: 0,
  counts: {unread: 0, notifying: 0, highlight: 0, marked: false}, notification: {room: null, default: 'all'}, latest_event: null,
})

fuzz('what’s new in a thread is what others said there after what was read last, here or elsewhere', 100, fc.asyncProperty(
  fc.array(saying, {maxLength: 7}), fc.boolean(), fc.record({a: fc.option(fc.nat(6)), b: fc.option(fc.nat(6))}), fc.array(step, {maxLength: 40}), async (before, signedInNow, mainRead, steps) => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      localStorage.clear()
      localStorage.setItem('achat.threads', JSON.stringify({deviceId: 'D', at: SINCE}))
      const say = ({room, thread, mine, notifies, wrong}: typeof saying extends fc.Arbitrary<infer T> ? T : never) => {
        const id = `$${world.all.length + 1}`
        clock += PACE
        world.all.push({id, room, threadId: THREADS[room][thread - 1] ?? null, mine, at: clock + wrong, wrong, notifies})
      }
      let clock = SINCE - 4 * PACE
      const readIn = {a: null as string | null, b: null as string | null}
      const world = createWorld(readIn)
      before.forEach(say)
      ROOMS.forEach(room => { readIn[room] = world.all.filter(one => one.room === room)[mainRead[room] ?? -1]?.id ?? null })
      world.sync(signedInNow ? 3 : Infinity)
      const settle = () => vi.advanceTimersByTimeAsync(0)

      const chat = createEngineChat(world.engine, {userId: ME, deviceId: 'D'})
      world.emit({type: 'room_list_diff', subscription: 0, diffs: [{op: 'reset', values: ROOMS.map(summary)}]})
      let shown: Room = 'a'
      /** The last that was marked read here. An earlier try can have failed, and then the server decides. */
      const readHere = new Map<string, string>()
      /** Until the server has heard what was read here, nothing else tells the order of what the room hasn't shown, and some are wrong. */
      const hasOnlyTimes = (threadId: string) => readHere.has(threadId) && world.inThread(threadId).some(({wrong}) => wrong) && !world.inThread(threadId).every(({id}) => world.drawn.ever.has(id))
      /** What was read or written last on another device isn't here, so the engine can't tell what came before it. */
      const isReadBeyond = (threadId: string) => {
        const last = world.inThread(threadId).findLast(({id, mine}) => mine || id === world.readUpTo.get(threadId))
        return last !== undefined && !world.engineHas.has(last.id)
      }
      const draw = async () => {
        await settle()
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
        } else if (now.act === 'remove') {
          const one = world.all[now.pick % world.all.length]
          if (one !== undefined && !world.deleted.has(one.id)) world.remove(one)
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
          only.reading.markRead(now.room).catch(() => {})
          if (last) readHere.set(threadId, last)
        } else if (now.act === 'markAllRead') {
          for (const {threadId, eventId} of chat.threads.news(now.room) as unknown as {threadId: string; eventId: string}[]) {
            const said = world.inThread(threadId)
            if (said.every(({id}) => world.drawn.ever.has(id))) expect(world.indexOf(eventId), 'nothing is left').toBeGreaterThanOrEqual(world.indexOf(said.findLast(({id, mine}) => !mine && !world.deleted.has(id))?.id))
            readHere.set(threadId, eventId)
          }
          chat.threads.markAllRead(now.room).catch(() => {})
        } else if (now.act === 'list') chat.threads.list(now.room).catch(() => {})
        else if (now.act === 'look') shown = now.room
        else if (now.act === 'connection') world.connect(now.on, now.keeps)
        else if (now.act === 'answer') world.answer(now.pick, now.ok)
        else if (now.act === 'answerAll') await world.answerAll(settle)
        else await vi.advanceTimersByTimeAsync(10_000)
        await draw()
        if (chat.threads.settled()) for (const room of ROOMS) for (const threadId of THREADS[room]) {
          if (hasOnlyTimes(threadId) || isReadBeyond(threadId)) continue
          const afterHere = world.inThread(threadId).filter(({id, mine}) => !mine && world.indexOf(id) > world.indexOf(readHere.get(threadId)))
          expect(chat.threads.unread(room, threadId), 'what was read here isn’t new, whatever the server says').toBeLessThanOrEqual(afterHere.length)
          // Notifications of threads without news are taken down then.
          const waits = world.inThread(threadId).some(({id, mine, notifies, at}) => {
            const isRead = [world.readUpTo, readHere].some(by => world.indexOf(by.get(threadId)) >= world.indexOf(id)) || world.inThread(threadId).some(one => one.mine && world.indexOf(one.id) > world.indexOf(id))
            return !mine && notifies && !isRead && at > SINCE && world.engineHas.has(id) && !world.deleted.has(id)
          })
          if (waits) expect(chat.threads.news(room).find(one => one.threadId === threadId)?.notifying, `it says that all in ${threadId} is counted`).toBeGreaterThan(0)
        }
      }

      world.connect(true, 100)
      for (let i = 0; i < 4; i++) {
        for (shown of ROOMS) await draw()
        await world.answerAll(settle)
        await vi.advanceTimersByTimeAsync(i ? 10_000 : 300_000) // first, the longest that achat waits to ask again
      }
      await world.answerAll(settle)

      const check = (listWasOpened: boolean) => {
        for (const room of ROOMS) for (const threadId of THREADS[room]) {
          const said = world.inThread(threadId)
          // Nobody tells achat of these.
          const gone = said.filter(({id}) => world.deleted.has(id) && !world.drawn.deleted.has(id))
          if (listWasOpened ? gone.some(({id}) => world.drawn.ever.has(id)) : gone.length) continue
          const lastRead = Math.max(said.findLastIndex(({mine}) => mine), ...[world.readUpTo, readHere].map(by => said.findIndex(({id}) => id === by.get(threadId))))
          if (hasOnlyTimes(threadId) || isReadBeyond(threadId)) continue
          const since = Math.min(SINCE, world.all[world.indexOf(readIn[room] ?? undefined)]?.at ?? SINCE)
          const fresh = said.filter(({id, mine, at}, i) => !mine && !world.deleted.has(id) && (lastRead >= 0 ? i > lastRead : at > since))
          // In a thread that was read once, the engine counts, and it doesn't hear of what a sync has left out (issue #186). In any
          // other, the server tells only of the last one, and of the rest those are known that the room has shown or that notify.
          const last = listWasOpened || !said.some(({id}) => world.deleted.has(id)) ? said.findLast(({id}) => !world.deleted.has(id)) : null
          const heard = fresh.filter(one => lastRead >= 0 ? world.engineHas.has(one.id) : one === last || world.drawn.ever.has(one.id) || (one.notifies && world.engineHas.has(one.id)))
          const news = chat.threads.news(room).find(one => one.threadId === threadId)
          const why = `${threadId}: ${JSON.stringify({news, fresh, heard: heard.length, lastRead: said[lastRead]?.id})}`
          const unread = chat.threads.unread(room, threadId)
          expect(unread, why).toBeGreaterThanOrEqual(heard.length)
          expect(unread, why).toBeLessThanOrEqual(fresh.length)
          expect(news?.notifying ?? 0, why).toBe(fresh.filter(({id, notifies}) => notifies && world.engineHas.has(id)).length)
        }
      }
      expect(chat.threads.settled()).toBe(true)
      check(false)
      // Somebody opens the list of threads.
      for (const room of ROOMS) chat.threads.list(room).catch(() => {})
      await world.answerAll(settle)
      check(true)
      chat.dispose()
    } finally {
      warn.mockRestore()
      vi.useRealTimers()
    }
  }))
