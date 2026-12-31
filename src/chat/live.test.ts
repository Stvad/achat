import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Engine} from '@/engine/engine'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createLive} from './live'
import {openTimeline} from './timeline'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

const setUp = async () => {
  const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 1, items: [item('old')]})}})
  let hear: (answered: boolean) => void = () => {}
  engine.onRoomsAnswered = (listener: Parameters<Engine['onRoomsAnswered']>[0]) => {
    hear = listener
    return () => {}
  }
  const room = openTimeline(engine, '!r', async () => {})
  const changed = vi.fn()
  const {missedIn, isLive} = createLive({engine, onDispose: () => {}, changed} as unknown as ChatCore)
  const change = (...diffs: object[]) => emit({type: 'timeline_diff', subscription: 1, diffs})
  let answer: boolean | undefined
  await pass(0)
  return {
    isLive, changed,
    /** Whether there's something to wait for. */
    look: async () => {
      const missed = missedIn(room)
      void missed?.then(any => { answer = any })
      await pass(0)
      return missed !== null
    },
    answer: () => answer,
    hear: (answered: boolean) => hear(answered),
    say: (state: string) => emit({type: 'sync_status', state}),
    add: (id: string, over = {}) => change({op: 'push_back', value: item(id, over)}),
    seen: () => change({op: 'set', index: 0, value: item('old', {read_by: ['@b:x']})}),
  }
}

it('waits for the server, and then for what comes with its answer', async () => {
  const {look, answer, hear, add} = await setUp()
  expect(await look()).toBe(true)
  await pass(60_000)
  expect(answer(), 'without a connection').toBeUndefined()
  hear(true)
  await pass(900) // on a slow phone
  add('one')
  await pass(400)
  add('two')
  await pass(400)
  expect(answer(), 'more may come').toBeUndefined()
  await pass(100)
  expect(answer()).toBe(true)
})

it('takes no other change for the messages', async () => {
  const {look, answer, hear, add, seen} = await setUp()
  await look()
  hear(true)
  await pass(50)
  seen()
  await pass(800)
  add('one')
  await pass(500)
  expect(answer()).toBe(true)
})

it('says when nothing was missed, whatever was sent from here meanwhile', async () => {
  const {look, answer, hear, add} = await setUp()
  await look()
  hear(true)
  add('mine', {is_own: true})
  await pass(3000)
  expect(answer()).toBe(false)
})

it('doesn’t wait for ever in a room where something always changes', async () => {
  const {look, answer, hear, seen} = await setUp()
  await look()
  hear(true)
  for (let i = 0; i < 28; i++) {
    seen()
    await pass(400)
  }
  expect(answer()).toBe(false)
})

it.each(['a request fails', 'the network is gone'])('starts over when %s while it waits', async what => {
  const {look, answer, hear, say, add} = await setUp()
  await look()
  hear(true)
  await pass(500)
  if (what === 'a request fails') hear(false)
  else say('offline')
  await pass(20_000)
  expect(answer()).toBeUndefined()
  hear(true)
  await pass(100)
  add('one')
  await pass(500)
  expect(answer()).toBe(true)
})

it('has nothing to wait for once that has all come, until the connection is lost', async () => {
  const {look, hear, say} = await setUp()
  say('live') // for keys
  await pass(5000)
  expect(await look()).toBe(true)
  hear(true)
  await pass(500)
  expect(await look()).toBe(true)
  await pass(500)
  expect(await look()).toBe(false)
  hear(true)
  say('syncing') // after a while without news
  expect(await look()).toBe(false)
  hear(false)
  expect(await look()).toBe(true)
  hear(true)
  expect(await look()).toBe(true)
})

it('says so once it’s all there', async () => {
  const {isLive, changed, hear} = await setUp()
  hear(true)
  await pass(900)
  expect([isLive(), changed.mock.calls.length]).toEqual([false, 1])
  await pass(110)
  expect([isLive(), changed.mock.calls.length]).toEqual([true, 2])
  hear(false)
  expect([isLive(), changed.mock.calls.length]).toEqual([false, 3])
})

it('says so too when the timer is a moment early by the clock', async () => {
  const {isLive, changed, hear} = await setUp()
  hear(true)
  await pass(500)
  vi.setSystemTime(Date.now() - 1)
  changed.mockImplementation(() => { heard.push(isLive()) })
  const heard: boolean[] = []
  await pass(600)
  expect(heard).toEqual([true])
})

it('says so at once when an answer is the first sign that the device was asleep', async () => {
  const {isLive, changed, hear} = await setUp()
  hear(true)
  await pass(1000)
  changed.mockClear()
  hear(true)
  expect(changed).not.toHaveBeenCalled()
  vi.setSystemTime(Date.now() + 3_600_000)
  hear(true)
  expect([isLive(), changed.mock.calls.length]).toEqual([false, 1])
})

it('starts over after the device was asleep', async () => {
  const {isLive, look, answer, hear, add} = await setUp()
  hear(true)
  for (let i = 0; i < 5; i++) {
    await pass(30_000) // no news, but an answer
    expect(isLive()).toBe(true)
    hear(true)
  }
  vi.setSystemTime(Date.now() + 3_600_000)
  expect(isLive()).toBe(false)
  expect(await look()).toBe(true)
  await pass(5000)
  expect(answer()).toBeUndefined()
  hear(true)
  add('one')
  await pass(500)
  expect(answer()).toBe(true)
  await pass(500)
  expect(isLive()).toBe(true)
})

it('waits for a thread that may lack replies, also when achat has long been in touch', async () => {
  const answer = Promise.withResolvers<object>()
  const {engine} = fakeEngine({timeline: {subscribe: async () => ({subscription: 1, items: [item('old')]}), refreshThread: () => answer.promise}})
  let hear: (answered: boolean) => void = () => {}
  engine.onRoomsAnswered = (listener: Parameters<Engine['onRoomsAnswered']>[0]) => {
    hear = listener
    return () => {}
  }
  const {missedIn, isLive} = createLive({engine, onDispose: () => {}, changed: vi.fn()} as unknown as ChatCore)
  hear(true)
  await pass(2000)
  expect(isLive()).toBe(true)
  expect(missedIn(openTimeline(engine, '!r', async () => {}))).toBeNull()
  const thread = openTimeline(engine, '!r', async () => {}, '$root')
  const missed = missedIn(thread)
  expect(missed).not.toBeNull()
  answer.resolve({added_reply: '$old', complete: true})
  expect(await missed).toBe(true)
  expect(missedIn(thread)).toBeNull()
})

describe('in a thread that falls behind once more', () => {
  const NOTHING = {added_reply: null, complete: true}
  /** `answers` are the server's, one for each time it's asked. A page brings the missing reply. */
  const setUpThread = async (...answers: {added_reply: string | null; complete: boolean}[]) => {
    const bring = () => emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'insert', index: 1, value: item('missed')}]})
    const {engine, emit} = fakeEngine({timeline: {
      subscribe: async () => ({subscription: 1, items: [item('old'), item('newest')]}),
      refreshThread: async () => {
        const answer = answers.shift() ?? NOTHING
        if (answer.added_reply) bring()
        return answer
      },
      paginate: async () => {
        bring()
        return {reached_end: false, added: true}
      },
    }})
    let hear: (answered: boolean) => void = () => {}
    engine.onRoomsAnswered = (listener: Parameters<Engine['onRoomsAnswered']>[0]) => {
      hear = listener
      return () => {}
    }
    const thread = openTimeline(engine, '!r', async () => {}, '$root')
    const {missedIn} = createLive({engine, onDispose: () => {}, changed: () => {}} as unknown as ChatCore)
    return {
      ask: () => missedIn(thread),
      connect: () => hear(true),
      untilFound: async () => {
        await pass(900)
        expect(thread.isBehind).toBe(false)
      },
      fallBehind: () => thread.catchUp(),
    }
  }

  it.each([
    ['the server’s answer', {added_reply: '$missed', complete: true}],
    ['an older page', {added_reply: null, complete: false}],
  ])('says that something was missed when it had been found already, with %s', async (_, answer) => {
    const {ask, connect, untilFound, fallBehind} = await setUpThread(answer)
    const missed = ask()
    connect()
    await untilFound()
    fallBehind()
    await pass(5000)
    expect(await missed).toBe(true)
  })

  it('says nothing of what was found before anybody asked', async () => {
    const {ask, connect, untilFound, fallBehind} = await setUpThread({added_reply: '$missed', complete: true})
    await untilFound()
    const missed = ask()
    connect()
    await pass(100)
    fallBehind()
    await pass(5000)
    expect(await missed).toBe(false)
  })
})
