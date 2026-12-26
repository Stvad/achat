import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createLive} from './live'
import type {Timeline} from './timeline'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const setUp = async (state = 'syncing') => {
  const {engine, emit} = fakeEngine({session: {syncStatus: async () => ({state})}})
  const items = [item('old')]
  const changes = new Set<() => void>()
  const room = {items, opened: Promise.resolve(), changesWithin: (ms: number) => new Promise<boolean>(resolve => {
    changes.add(() => resolve(true))
    setTimeout(() => resolve(false), ms)
  })} as unknown as Timeline
  const {missedIn} = createLive({engine, onDispose: () => {}} as unknown as ChatCore)
  await vi.advanceTimersByTimeAsync(0)
  let answer: boolean | null | undefined
  return {
    look: () => {
      const missed = missedIn(room)
      if (!missed) return null
      void missed.then(any => { answer = any })
      return missed
    },
    answer: () => answer,
    say: (now: string) => emit({type: 'sync_status', state: now}),
    add: (id: string, over = {}) => {
      items.push(item(id, over))
      changes.forEach(tell => tell())
    },
  }
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

it('waits for the server, and then for what comes with its answer', async () => {
  const {look, answer, say, add} = await setUp()
  expect(look()).not.toBeNull()
  await pass(60_000)
  expect(answer(), 'without a connection').toBeUndefined()
  say('live')
  await pass(1500) // on a slow phone
  add('one')
  await pass(400)
  add('two')
  await pass(400)
  expect(answer(), 'more may come').toBeUndefined()
  await pass(200)
  expect(answer()).toBe(true)
})

it('says when nothing was missed, whatever was sent from here meanwhile', async () => {
  const {look, answer, say, add} = await setUp()
  look()
  await pass(0)
  say('live')
  add('mine', {is_own: true})
  await pass(3000)
  expect(answer()).toBe(false)
})

it('has nothing to wait for once that has all come, until the connection is lost', async () => {
  const {look, say} = await setUp()
  say('live')
  await pass(1000)
  expect(look()).not.toBeNull()
  await pass(1000)
  expect(look()).toBeNull()
  say('live')
  expect(look()).toBeNull()
  say('offline')
  expect(look()).not.toBeNull()
  say('live')
  expect(look()).not.toBeNull()
})

it('asks how things are when it starts, in case that was said before', async () => {
  const {look} = await setUp('live')
  await pass(2000)
  expect(look()).toBeNull()
})
