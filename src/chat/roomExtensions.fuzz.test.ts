import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createAnswers, fuzz} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createRoomExtensions} from './roomExtensions'

// Someone who presses Add again after an error has added one extension, not two. And whatever fails and
// whichever answer comes first, the list ends as the server's.

const ROOM = '!a:x'
const TYPE = 'dev.achat.room.extension'
const step = fc.record({
  act: fc.constantFrom('add', 'again', 'again', 'remove', 'others', 'sync', 'gap', 'offline', 'online', 'online', 'answer', 'answer', 'answer', 'answer', 'answer', 'loses'),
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
  const point = (id: string, event: string | null) => {
    changes++
    server.set(id, event)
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
    messages: {
      sendRawEvent: ({content}: {content: Record<string, {source: string}>}) => ask(() => {
        const event = `$${codes.size}`
        codes.set(event, content['dev.achat.extension'].source)
        return event
      }),
    },
  })
  let gap: (roomId: string) => void = () => {}
  const endings: (() => void)[] = []
  const extensions = createRoomExtensions({engine, changed: async () => {}, rooms: () => [], onDispose: (act: () => void) => endings.push(act), onGap: (act: typeof gap) => { gap = act }} as unknown as ChatCore)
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
  const sync = () => {
    engineHas = state()
    told = changes
    emit({type: 'timeline_diff', diffs: [{op: 'push_back', value: {content: {kind: 'state_event', event_type: TYPE}}}]})
  }
  extensions.open(ROOM)
  for (const [i, {act, pick}] of steps.entries()) {
    if (act === 'add') add(`code ${i}`)
    else if (act === 'again') failed.splice(pick % (failed.length || 1), 1).forEach(add)
    else if (act === 'others') point(`other-${pick}`, i % 3 ? `$other ${i}` : null)
    else if (act === 'remove') void extensions.remove(ROOM, `other-${pick}`).catch(() => {})
    else if (act === 'sync') sync()
    else if (act === 'gap') {
      told = changes // it asks for all of it then
      gap(ROOM)
    }
    else if (act === 'offline' || act === 'online') online = act === 'online'
    else answer(pick, act === 'answer')
    await settle()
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
  await vi.advanceTimersByTimeAsync(30_000)
  await answerAll(settle)
  expect(missing, 'added, and not in the list').toEqual([])
  const there = [...server].filter(([, event]) => event).toSorted(([a], [b]) => (a < b ? -1 : 1))
  expect(extensions.list(ROOM).map(({id, eventId}) => [id, eventId])).toEqual(there)
  expect(there.flatMap(([, event]) => codes.get(event!) ?? []).toSorted()).toEqual(added.toSorted())
  endings.forEach(act => act())
  vi.useRealTimers()
  vi.restoreAllMocks()
}))
