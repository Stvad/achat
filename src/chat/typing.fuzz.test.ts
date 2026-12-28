import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {createCatcher, fuzz} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createTyping, TYPING_IN} from './typing'

// Somebody types, pauses and changes places, in two rooms and their threads, and now and then changes whether others may know,
// while requests are slow, fail or lose their answer, and achat is closed and opened again. Another achat hears what arrives.
// It shows them where they type and nowhere else, and nothing is sent once they've stopped, moved on or stopped sharing it.

const [ME, OTHER, ROOMS, THREADS] = ['@me:x', '@b:x', ['!r:x', '!s:x'], ['$one', '$two']]
const PLACES = [null, ...THREADS]

const where = {room: fc.constantFrom(...ROOMS), threadId: fc.constantFrom(...PLACES)}
const step = fc.oneof(
  {weight: 5, arbitrary: fc.record({act: fc.constant('type' as const), ...where})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('pause' as const), ...where})},
  {weight: 8, arbitrary: fc.record({act: fc.constant('answer' as const), which: fc.nat(3), how: fc.constantFrom('works', 'works', 'works', 'fails', 'loses its answer')})},
  // Each is short, because a request doesn't take a minute. A long one comes when none is on its way.
  {weight: 2, arbitrary: fc.record({act: fc.constant('wait' as const), ms: fc.constantFrom(1000, 30_000, 70_000)})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('share' as const), on: fc.boolean()})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('reopen' as const)})},
)

beforeEach(() => void vi.useFakeTimers({toFake: ['Date']}))
afterEach(() => void vi.useRealTimers())
const settle = () => new Promise(resolve => setImmediate(resolve))

const coreOf = (engine: unknown, userId: string) => ({engine, userId, rooms: () => ROOMS.map(room_id => ({room_id})), changed: async () => {}, onDispose: () => {}}) as unknown as ChatCore

fuzz('shows somebody only where they type, whatever overtakes what', 400, fc.asyncProperty(fc.array(step, {maxLength: 25}), async steps => {
  const {expecting, rethrow} = createCatcher()
  const heard = fakeEngine({})
  const other = createTyping(coreOf(heard.engine, OTHER), () => true)
  const shownIn = (room: string) => PLACES.filter(place => other.in(room, place).includes(ME))

  let isShared = true
  /** What this person does now, by room. */
  const doing = new Map<string, {threadId: string | null; isTyping: boolean}>()
  let open: {arrive: () => void; end: (ok: boolean) => void}[] = []
  const request = <T,>(value: T, arrive = () => {}) => new Promise<T>((resolve, reject) => {
    open.push({arrive, end: ok => (ok ? resolve(value) : reject(new Error('offline')))})
  })
  const start = () => createTyping(coreOf(fakeEngine({
    members: {list: () => request([ME, OTHER].map(user_id => ({user_id})))},
    widgets: {sendToDevice: ({messages}: {messages: Record<string, Record<string, {room_id: string; thread_id: string | null}>>}) => {
      const content = messages[OTHER]['*']
      expecting(() => expect({isShared, ...doing.get(content.room_id)}).toEqual({isShared: true, isTyping: true, threadId: content.thread_id}))
      return request(null, () => heard.emit({type: 'widget_to_device', encrypted: false, event: {type: TYPING_IN, sender: ME, content}}))
    }},
    messages: {setTyping: ({room_id, typing}: {room_id: string; typing: boolean}) => {
      expecting(() => expect({isShared, isTyping: doing.get(room_id)?.isTyping}).toEqual({isShared: true, isTyping: typing}))
      const {threadId} = doing.get(room_id)!
      return request(null, () => {
        heard.emit({type: 'typing', room_id, user_ids: typing ? [ME] : []})
        expecting(() => expect(shownIn(room_id)).toEqual(typing ? [threadId] : []))
      })
    }},
  }).engine, ME), () => isShared)
  let mine = start()

  const type = (room: string, threadId: string | null) => {
    doing.set(room, {threadId, isTyping: true})
    mine.tell(room, threadId, true).catch(() => {})
  }
  const answer = (which: number, how: string) => {
    const [asked] = open.splice(which % (open.length || 1), 1)
    if (how !== 'fails') asked?.arrive()
    asked?.end(how === 'works')
  }
  const answerAll = async () => {
    for (await settle(); open.length; await settle()) answer(0, 'works')
  }

  for (const now of steps) {
    if (now.act === 'type') type(now.room, now.threadId)
    else if (now.act === 'pause') {
      const {room, threadId} = now
      if (doing.get(room)?.threadId === threadId) doing.set(room, {threadId, isTyping: false})
      mine.tell(room, threadId, false).catch(() => {})
    } else if (now.act === 'answer') answer(now.which, now.how)
    else if (now.act === 'wait') {
      if (now.ms > 1000) await answerAll()
      vi.setSystemTime(Date.now() + now.ms)
    } else if (now.act === 'share') isShared = now.on
    else {
      open = [] // and nothing of the old one goes on
      doing.clear()
      mine = start()
    }
    await settle()
    rethrow()
  }

  isShared = true
  await answerAll()
  for (const room of ROOMS) {
    const last = doing.get(room)
    if (!last) continue
    if (last.isTyping) type(room, last.threadId)
    else mine.tell(room, last.threadId, false).catch(() => {})
    await answerAll()
    expect(shownIn(room)).toEqual(last.isTyping ? [last.threadId] : [])
  }
  rethrow()
}))

const anything = fc.oneof(fc.constantFrom<unknown>(TYPING_IN, OTHER, ME, ...ROOMS, ...THREADS, NaN), fc.jsonValue())
const event = fc.oneof(anything, fc.record({
  type: fc.oneof({weight: 5, arbitrary: fc.constant<unknown>(TYPING_IN)}, anything), sender: fc.oneof(fc.constant<unknown>('@c:x'), anything),
  content: fc.oneof({weight: 5, arbitrary: fc.record({room_id: fc.oneof(fc.constant<unknown>(ROOMS[0]), anything), thread_id: anything, at: fc.oneof(fc.constant<unknown>('now'), anything)}, {requiredKeys: []})}, anything),
}, {requiredKeys: []}))

fuzz('nobody can move somebody else, whatever they send', 300, fc.property(fc.array(event, {maxLength: 10}), events => {
  const {engine, emit} = fakeEngine({})
  const typing = createTyping(coreOf(engine, ME), () => true)
  emit({type: 'typing', room_id: ROOMS[0], user_ids: [OTHER]})
  const fromOthers = events.filter(one => (one as {sender?: unknown} | null)?.sender !== OTHER)
  // 'now' stands for the time, which the case can't know.
  for (const one of fromOthers) {
    const content = (one as {content?: {at?: unknown}} | null)?.content
    emit({type: 'widget_to_device', encrypted: false, event: content?.at === 'now' ? {...one as object, content: {...content, at: Date.now()}} : one})
  }
  expect(typing.in(ROOMS[0], null)).toEqual([OTHER])
}))
