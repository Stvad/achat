import {expect, it, vi} from 'vitest'
import type {ReactionGroup} from '@/engine/generated/protocol'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createLateReactions} from './lateReactions'

const ME = '@me:x'
const setUp = (reactions: Record<string, ReactionGroup[]>) => {
  const calls = {eventReactions: vi.fn(async ({event_id}: {event_id: string}) => reactions[event_id] ?? []), redactReaction: vi.fn(async () => {})}
  const {engine} = fakeEngine({messages: calls})
  const changed = vi.fn(async () => {})
  return {late: createLateReactions({engine, userId: ME, changed} as unknown as ChatCore), calls, changed}
}
const group = (key: string, ...senders: string[]): ReactionGroup => ({key, senders}) as ReactionGroup
const message = (eventId: string, ...mine: string[]) => ({roomId: '!r:x', eventId, reactions: mine.map(key => ({key, mine: true}))}) as unknown as Message

it('adds the reactions that came long after a message', async () => {
  const {late, changed} = setUp({$a: [group('👍', '@b:x', '@c:x'), group('🎉', '@c:x')]})
  const [a, b] = [item('a', {reactions: [group('👍', '@b:x')]}), item('b')]
  await late.ask('!r:x', [a, b], '$a', () => true)
  expect(late.shown(a).reactions).toEqual([group('👍', '@b:x', '@c:x'), group('🎉', '@c:x')])
  expect(late.shown(a), 'nothing is drawn again without a change').toBe(late.shown(a))
  expect(late.shown(b)).toBe(b)
  expect(changed).toHaveBeenCalledOnce()
})

it('goes by the engine as soon as that knows a reaction, also once it’s taken back', async () => {
  const {late} = setUp({$a: [group('👍', '@c:x')]})
  await late.ask('!r:x', [item('a')], '$a', () => true)
  expect(late.shown(item('a', {reactions: [group('👍', '@c:x')]})).reactions).toEqual([group('👍', '@c:x')])
  expect(late.shown(item('a')).reactions).toEqual([])
})

it('asks about the nearest messages first, not about replies in threads, and stops once it’s closed', async () => {
  const {late, calls} = setUp({})
  const items = [item('a'), item('b'), item('c', {thread_root: '$x'}), item('d'), item('e')]
  let left = 3
  await late.ask('!r:x', items, '$d', () => left-- > 0)
  expect(calls.eventReactions.mock.calls.map(([{event_id}]) => event_id)).toEqual(['$d', '$e', '$b'])
})

it('takes your own back itself, because the engine would send it once more', async () => {
  const {late, calls} = setUp({$a: [group('👍', '@c:x', ME)]})
  await late.ask('!r:x', [item('a')], '$a', () => true)
  expect(await late.takeBack(message('$a', '👍', '🎉'), '🎉')).toBe(false)
  expect(calls.redactReaction).not.toHaveBeenCalled()
  expect(await late.takeBack(message('$a'), '👍'), 'it’s gone already, which only the usual list knows').toBe(false)
  const done = late.takeBack(message('$a', '👍'), '👍')
  expect(late.shown(item('a')).reactions, 'at once').toEqual([group('👍', '@c:x')])
  expect(await done).toBe(true)
  expect(calls.redactReaction).toHaveBeenCalledWith({room_id: '!r:x', event_id: '$a', key: '👍', sender: ME})
  expect(await late.takeBack(message('$a', '👍'), '👍')).toBe(false)
})

it('shows your own again when it couldn’t be taken back', async () => {
  const {late, calls} = setUp({$a: [group('👍', ME)]})
  await late.ask('!r:x', [item('a')], '$a', () => true)
  calls.redactReaction.mockRejectedValueOnce(new Error('offline'))
  await expect(late.takeBack(message('$a', '👍'), '👍')).rejects.toThrow('offline')
  expect(late.shown(item('a')).reactions).toEqual([group('👍', ME)])
})

it('shows only what wasn’t taken back again, when two are on their way', async () => {
  const {late, calls} = setUp({$a: [group('👍', '@c:x', ME), group('🎉', ME)]})
  await late.ask('!r:x', [item('a')], '$a', () => true)
  const answers = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  answers.forEach(({promise}) => calls.redactReaction.mockReturnValueOnce(promise))
  const [thumb, party] = ['👍', '🎉'].map(key => late.takeBack(message('$a', key), key))
  expect(late.shown(item('a')).reactions).toEqual([group('👍', '@c:x')])
  answers[1].reject(new Error('offline'))
  await expect(party).rejects.toThrow('offline')
  expect(late.shown(item('a')).reactions).toEqual([group('👍', '@c:x'), group('🎉', ME)])
  answers[0].reject(new Error('offline'))
  await expect(thumb).rejects.toThrow('offline')
  expect(late.shown(item('a')).reactions).toEqual([group('👍', '@c:x', ME), group('🎉', ME)])
})

it('shows none under a message that was deleted', async () => {
  const {late} = setUp({$a: [group('👍', '@c:x')]})
  await late.ask('!r:x', [item('a')], '$a', () => true)
  const deleted = item('a', {content: {kind: 'redacted'}})
  expect(late.shown(deleted)).toBe(deleted)
})

it('forgets those that are gone when it asks again', async () => {
  const reactions = {$a: [group('👍', '@c:x')]}
  const {late} = setUp(reactions)
  await late.ask('!r:x', [item('a')], '$a', () => true)
  reactions.$a = []
  await late.ask('!r:x', [item('a')], '$a', () => true)
  expect(late.shown(item('a')).reactions).toEqual([])
})
