import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createAnswers, fuzz} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createRoomExtensions} from './roomExtensions'

// Someone who presses Add again after an error has added one extension, not two. And whatever fails and
// whichever answer comes first, the list ends as the server's. On the way it never has one that the conversation told is gone, also while the engine still answers from before.
// And while it says that it's settled, it has all that there was when achat was last told of something.

const ROOM = '!a:x'
const TYPE = 'dev.achat.room.extension'
const step = fc.record({
  act: fc.constantFrom('add', 'again', 'again', 'remove', 'others', 'sync', 'sync', 'copy', 'gap', 'offline', 'online', 'online', 'answer', 'answer', 'answer', 'answer', 'answer', 'loses'),
  pick: fc.nat(5),
})

fuzz('adds one extension, however often that’s tried, and shows what the server has', 60, fc.asyncProperty(fc.array(step, {maxLength: 40, size: 'max'}), async steps => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  /** Which message each extension points to. */
  const server = new Map<string, string | null>()
  /** The code in each message. */
  const codes = new Map<string, string>()
  const state = () => [...server].map(([id, event]) => ({type: TYPE, state_key: id, sender: '@ann:x', content: event ? {event} : {}}))
  let [engineHas, online] = [state(), true]
  /** How often something changed there, and of how much of that achat was told. Not by what's there: that can change and change back. */
  let [changes, told] = [0, 0]
  const untold: [string, string | null][] = []
  /** What each pointed to since the last news of it, that one first. */
  const since = new Map<string, (string | null)[]>()
  /** What there was at the last news or gap, without what changed after that. */
  let atLeast = new Map<string, string | null>()
  const point = (id: string, event: string | null) => {
    changes++
    atLeast.delete(id)
    server.set(id, event)
    untold.push([id, event])
    since.set(id, [...since.get(id) ?? [], event])
  }
  const {later, answer, answerAll} = createAnswers()
  /** It happens when it's asked for, and then the answer can still get lost. */
  const ask = <T,>(act: () => T): Promise<T> => {
    if (!online) return Promise.reject(new Error('offline'))
    const result = act()
    return later(() => result)
  }
  const {engine, emit} = fakeEngine({
    room_state: {
      eventsRaw: async () => engineHas, fullState: () => ask(state),
      sendEvent: ({state_key, content}: {state_key: string; content: {event?: string}}) => ask(() => point(state_key, content.event ?? null)),
    },
    timeline: {eventSource: async () => ({source: JSON.stringify({type: TYPE}), encrypted: false})},
    messages: {
      sendRawEvent: ({content}: {content: Record<string, {source: string}>}) => ask(() => {
        const event = `$${codes.size}`
        codes.set(event, content['dev.achat.extension'].source)
        return event
      }),
    },
  })
  let gap: (roomId: string) => void = () => {}
  let tell: Parameters<ChatCore['onState']>[0] = () => {}
  const endings: (() => void)[] = []
  const extensions = createRoomExtensions({engine, changed: async () => {}, rooms: () => [{room_id: ROOM, state: 'joined'}], onDispose: (act: () => void) => endings.push(act), onGap: (act: typeof gap) => { gap = act }, onState: (act: typeof tell) => { tell = act }} as unknown as ChatCore)
  /** On another thread, which no clock here stops. */
  const hashing = new Set<Promise<unknown>>()
  const digest = crypto.subtle.digest.bind(crypto.subtle)
  vi.spyOn(crypto.subtle, 'digest').mockImplementation((...what) => {
    const hash = digest(...what)
    hashing.add(hash)
    void hash.finally(() => hashing.delete(hash))
    return hash
  })
  const settle = async () => {
    do {
      await Promise.all(hashing)
      await vi.advanceTimersByTimeAsync(0)
    } while (hashing.size)
  }
  const failed: string[] = []
  const added: string[] = []
  const missing: string[] = []
  const isShown = (source: string) => extensions.list(ROOM).some(({eventId}) => codes.get(eventId) === source)
  const add = (source: string) => void extensions.put(ROOM, {name: 'Links', source}).then(() => (isShown(source) ? added : missing).push(source), () => failed.push(source))
  /** The conversation tells of everything since. The engine's copy can still be from before (`copy`). */
  const sync = () => {
    told = changes
    atLeast = new Map(server)
    for (const [id, event] of untold.splice(0)) {
      since.set(id, [event])
      tell(ROOM, [{kind: 'state_event', event_type: TYPE, state_key: id, content: event ? {event} : {}, prev_content: null, change: null, event_id: '$change'}], true)
    }
    emit({type: 'room_list_diff', subscription: 0, diffs: [{op: 'set', index: 0, value: {room_id: ROOM}}]} as never)
  }
  extensions.open(ROOM)
  for (const [i, {act, pick}] of steps.entries()) {
    if (act === 'add') add(`code ${i}`)
    else if (act === 'again') failed.splice(pick % (failed.length || 1), 1).forEach(add)
    else if (act === 'others') point(`other-${pick}`, i % 3 ? `$other ${i}` : null)
    else if (act === 'remove') void extensions.remove(ROOM, `other-${pick}`).catch(() => {})
    else if (act === 'sync') sync()
    else if (act === 'copy') engineHas = state()
    else if (act === 'gap') {
      told = changes // it asks for all of it then
      atLeast = new Map(server)
      gap(ROOM)
    }
    else if (act === 'offline' || act === 'online') online = act === 'online'
    else answer(pick, act === 'answer')
    await settle()
    // It can know more than it was told, as it asks the server, but nothing that's from before the last news.
    for (const {id, eventId} of extensions.list(ROOM)) expect(since.get(id), `step ${i}: ${id}`).toContain(eventId)
    for (const id of extensions.replaced(ROOM)) expect(since.get(id)!.some(event => event !== null), `step ${i}: ${id} was removed`).toBe(true)
    if (extensions.isSettled(ROOM)) for (const [id, event] of atLeast) expect(extensions.list(ROOM).find(each => each.id === id)?.eventId ?? null, `step ${i}: ${id} is settled`).toBe(event)
  }
  // Only what it wasn't told of yet, or this would put right whatever went wrong before.
  const catchUp = () => { if (told !== changes) sync() }
  online = true
  catchUp()
  for (const {pick} of steps) {
    answer(pick, true)
    await settle()
  }
  await answerAll(settle)
  while (failed.length) {
    add(failed.pop()!)
    await settle()
    await answerAll(settle)
  }
  catchUp()
  for (let i = 0; i < 4; i++) {
    await vi.advanceTimersByTimeAsync(30_000)
    await answerAll(settle)
  }
  await answerAll(settle)
  expect(missing, 'added, and not in the list').toEqual([])
  const there = [...server].filter(([, event]) => event).toSorted(([a], [b]) => (a < b ? -1 : 1))
  expect(extensions.list(ROOM).map(({id, eventId}) => [id, eventId])).toEqual(there)
  expect([extensions.replaced(ROOM), extensions.isSettled(ROOM)]).toEqual([[], true])
  expect(there.flatMap(([, event]) => codes.get(event!) ?? []).toSorted()).toEqual(added.toSorted())
  endings.forEach(act => act())
  vi.useRealTimers()
  vi.restoreAllMocks()
}))
