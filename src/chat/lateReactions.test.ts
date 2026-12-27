import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import type {ReactionGroup, TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createLateReactions} from './lateReactions'

const [ME, ROOM] = ['@me:x', '!r:x']
const idOf = (eventId: string, key: string, sender: string) => `${eventId} ${key} ${sender}`
const toEvents = (eventId: string, groups: readonly ReactionGroup[]) => groups.flatMap(({key, senders}) => senders.map(sender => (
  {event_id: idOf(eventId, key, sender), type: 'm.reaction', sender, content: {'m.relates_to': {rel_type: 'm.annotation', event_id: eventId, key}}})))
const setUp = (reactions: Record<string, ReactionGroup[]>) => {
  const calls = {
    roomEventRelations: vi.fn(async ({event_id: id}: {event_id: string; from?: string | null}): Promise<{chunk: unknown[]; next_batch: string | null; prev_batch: null}> => ({chunk: toEvents(id, reactions[id] ?? []), next_batch: null, prev_batch: null})),
    redactReaction: vi.fn(async () => {}),
  }
  const {engine, emit} = fakeEngine({messages: calls, timeline: calls})
  const changed = vi.fn(async () => {})
  const late = createLateReactions({engine, userId: ME, changed, onDispose: () => {}} as unknown as ChatCore)
  /** Looks there from now on. Gives what ends that. */
  const follow = (list: {items: readonly TimelineItemView[]}, eventId = '$a') => {
    let isWanted = true
    void late.follow(ROOM, list, eventId, () => isWanted)
    return () => { isWanted = false }
  }
  /** Looks there until everything has been asked, or for that long. */
  const look = async (items: readonly TimelineItemView[], eventId = '$a', ms = 0) => {
    const stop = follow({items}, eventId)
    await vi.advanceTimersByTimeAsync(ms)
    stop()
  }
  const redact = (id: string, more: object = {redacts: id}) => emit({type: 'widget_room_event', event: {type: 'm.room.redaction', room_id: ROOM, content: {}, ...more}})
  return {late, calls, changed, follow, look, redact, asked: () => calls.roomEventRelations.mock.calls.map(([{event_id: id}]) => id)}
}
const group = (key: string, ...senders: string[]): ReactionGroup => ({key, senders}) as ReactionGroup
const message = (eventId: string, ...mine: string[]) => ({roomId: ROOM, eventId, reactions: mine.map(key => ({key, mine: true}))}) as unknown as Message
const failure = (detail: object) => new EngineError('request', JSON.stringify(detail))

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('adds the reactions that came long after a message', async () => {
  const {late, changed, look} = setUp({$a: [group('👍', '@b:x', '@c:x'), group('🎉', '@c:x')]})
  const [a, b] = [item('a', {reactions: [group('👍', '@b:x')]}), item('b')]
  await look([a, b], '$a')
  expect(late.shown(a).reactions).toEqual([group('👍', '@b:x', '@c:x'), group('🎉', '@c:x')])
  expect(late.shown(a), 'nothing is drawn again without a change').toBe(late.shown(a))
  expect(late.shown(b)).toBe(b)
  expect(changed).toHaveBeenCalledOnce()
})

it('goes by the engine as soon as that knows a reaction, also once it’s taken back', async () => {
  const {late, look} = setUp({$a: [group('👍', '@c:x')]})
  await look([item('a')], '$a')
  expect(late.shown(item('a', {reactions: [group('👍', '@c:x')]})).reactions).toEqual([group('👍', '@c:x')])
  expect(late.shown(item('a')).reactions).toEqual([])
})

it('asks about the nearest messages first, and not about replies in threads', async () => {
  const {look, asked} = setUp({})
  await look([item('a'), item('b'), item('c', {thread_root: '$x'}), item('d'), item('e')], '$d')
  expect(asked()).toEqual(['$d', '$e', '$b', '$a'])
})

it('stops when nobody looks any more, and goes on where it was when somebody does again', async () => {
  const {late, calls, asked, follow} = setUp({$b: [group('👍', '@c:x')]})
  const list = {items: [item('a'), item('b'), item('c')]}
  const answer = Promise.withResolvers<{chunk: unknown[]; next_batch: null; prev_batch: null}>()
  calls.roomEventRelations.mockReturnValueOnce(answer.promise)
  const stop = follow(list)
  stop()
  answer.resolve({chunk: toEvents('$a', [group('🎉', '@c:x')]), next_batch: null, prev_batch: null})
  await vi.advanceTimersByTimeAsync(100_000)
  expect(asked()).toEqual(['$a'])
  expect(late.shown(list.items[0]).reactions, 'what was on its way counts').toEqual([group('🎉', '@c:x')])
  follow(list)
  await vi.advanceTimersByTimeAsync(0)
  expect(asked()).toEqual(['$a', '$b', '$c'])
  follow(list)
  await vi.advanceTimersByTimeAsync(0)
  expect(asked(), 'each once').toHaveLength(3)
})

it('leaves the server alone for as long as it asks for, also about another place', async () => {
  const {late, calls, asked, follow} = setUp({$a: [group('👍', '@c:x')]})
  calls.roomEventRelations.mockRejectedValueOnce(failure({code: 'rate_limited', retry_after_ms: 90_000}))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const stop = follow({items: [item('a')]})
  await vi.advanceTimersByTimeAsync(10_000)
  stop()
  follow({items: [item('a'), item('b')]})
  await vi.advanceTimersByTimeAsync(79_000)
  expect(asked()).toEqual(['$a'])
  await vi.advanceTimersByTimeAsync(1000)
  expect(asked()).toEqual(['$a', '$a', '$b'])
  expect(late.shown(item('a')).reactions).toEqual([group('👍', '@c:x')])
})

it('goes on with a message that failed only after somebody had left and come back', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {follow, calls, asked} = setUp({})
  const list = {items: [item('a'), item('b')]}
  const answer = Promise.withResolvers<never>()
  calls.roomEventRelations.mockReturnValueOnce(answer.promise)
  follow(list)()
  follow(list)
  await vi.advanceTimersByTimeAsync(0)
  expect(asked(), 'one at a time').toEqual(['$a'])
  answer.reject(failure({code: 'unavailable'}))
  await vi.advanceTimersByTimeAsync(10_000)
  expect(asked()).toEqual(['$a', '$b', '$a'])
})

it('doesn’t wait for ever for an answer, and one that comes too late changes nothing', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {late, follow, calls, asked} = setUp({$a: [group('👍', '@b:x')]})
  const answer = Promise.withResolvers<{chunk: unknown[]; next_batch: string; prev_batch: null}>()
  calls.roomEventRelations.mockReturnValueOnce(answer.promise as never)
  follow({items: [item('a'), item('b')]})
  await vi.advanceTimersByTimeAsync(60_000)
  expect(asked()).toEqual(['$a', '$b', '$a'])
  answer.resolve({chunk: [], next_batch: 'more', prev_batch: null})
  await vi.advanceTimersByTimeAsync(60_000)
  expect(asked()).toHaveLength(3)
  expect(late.shown(item('a')).reactions).toEqual([group('👍', '@b:x')])
})

it('waits longer and longer also when the server says that a moment is enough', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {follow, calls} = setUp({})
  calls.roomEventRelations.mockRejectedValue(failure({code: 'rate_limited', retry_after_ms: 1}))
  follow({items: [item('a')]})
  await vi.advanceTimersByTimeAsync(600_000)
  expect(calls.roomEventRelations.mock.calls.length).toBeLessThan(20)
})

it('gives up on a server that can’t tell', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {follow, calls} = setUp({})
  calls.roomEventRelations.mockRejectedValue(failure({code: 'unsupported'}))
  follow({items: [item('a'), item('b')]})
  await vi.advanceTimersByTimeAsync(600_000)
  expect(calls.roomEventRelations).toHaveBeenCalledOnce()
})

it('goes on with the others after a failure, and tries that one again later', async () => {
  const {late, calls, asked, follow} = setUp({$a: [group('👍', '@c:x')]})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  calls.roomEventRelations.mockRejectedValueOnce(failure({code: 'failed'}))
  follow({items: [item('a'), item('b')]})
  await vi.advanceTimersByTimeAsync(999)
  expect(asked()).toEqual(['$a'])
  await vi.advanceTimersByTimeAsync(1)
  expect(asked()).toEqual(['$a', '$b', '$a'])
  expect(late.shown(item('a')).reactions).toEqual([group('👍', '@c:x')])
})

it('asks less and less often while everything fails', async () => {
  const {calls, follow} = setUp({})
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  calls.roomEventRelations.mockRejectedValue(failure({code: 'unavailable'}))
  follow({items: [item('a'), item('b')]})
  await vi.advanceTimersByTimeAsync(600_000)
  expect(calls.roomEventRelations.mock.calls.length).toBeLessThan(20)
  expect(warn).toHaveBeenCalledOnce()
})

it('doesn’t ask again about one that the server won’t tell of', async () => {
  const {look, calls, asked} = setUp({})
  calls.roomEventRelations.mockRejectedValueOnce(failure({code: 'denied', report: {frames: [], http: {status: 403, errcode: 'M_FORBIDDEN'}}}))
  await look([item('a'), item('b')], '$a', 100_000)
  expect(asked()).toEqual(['$a', '$b'])
})

it('reads all pages, and only what is a reaction to that message', async () => {
  const {late, calls, look} = setUp({})
  const [good, other] = [toEvents('$a', [group('👍', '@b:x')]), toEvents('$other', [group('👎', '@b:x')])]
  const odd = [null, 7, {}, {...good[0], sender: 5}, {...good[0], content: null}, {...good[0], content: {'m.relates_to': {rel_type: 'm.annotation', event_id: '$a', key: {}}}}, {...good[0], type: 'm.room.message'}]
  calls.roomEventRelations.mockResolvedValueOnce({chunk: [...odd, ...other, ...good], next_batch: 'more', prev_batch: null})
    .mockResolvedValueOnce({chunk: toEvents('$a', [group('👍', '@c:x')]), next_batch: null, prev_batch: null})
  await look([item('a')])
  expect(calls.roomEventRelations.mock.calls.map(([{from}]) => from)).toEqual([null, 'more'])
  expect(late.shown(item('a')).reactions).toEqual([group('👍', '@b:x', '@c:x')])
})

it('comes to an end when a server always says that there’s more', async () => {
  const {calls, look} = setUp({})
  calls.roomEventRelations.mockResolvedValue({chunk: [], next_batch: 'more', prev_batch: null})
  await look([item('a')])
  expect(calls.roomEventRelations.mock.calls.length).toBeLessThan(20)
})

it('takes one away as soon as it’s taken back, though no list knows it', async () => {
  const {late, look, redact, changed} = setUp({$a: [group('👍', '@b:x', '@c:x')]})
  await look([item('a')])
  changed.mockClear()
  redact('$something')
  redact(idOf('$a', '👍', '@c:x'), {redacts: idOf('$a', '👍', '@c:x'), room_id: '!other:x'})
  expect(changed).not.toHaveBeenCalled()
  redact(idOf('$a', '👍', '@c:x'))
  expect(late.shown(item('a')).reactions).toEqual([group('👍', '@b:x')])
  redact('', {content: {redacts: idOf('$a', '👍', '@b:x')}}) // newer rooms
  expect(late.shown(item('a')).reactions).toEqual([])
  expect(changed).toHaveBeenCalledTimes(2)
})

it('doesn’t show one that was taken back while the server was answering', async () => {
  const {late, calls, redact, follow} = setUp({})
  const answer = Promise.withResolvers<{chunk: unknown[]; next_batch: null; prev_batch: null}>()
  calls.roomEventRelations.mockReturnValueOnce(answer.promise)
  follow({items: [item('a')]})
  redact(idOf('$a', '👍', '@c:x'))
  redact(idOf('$a', '👍', '@b:x'), {redacts: idOf('$a', '👍', '@b:x'), room_id: '!other:x'}) // which anybody can send
  answer.resolve({chunk: toEvents('$a', [group('👍', '@b:x', '@c:x')]), next_batch: null, prev_batch: null})
  await vi.advanceTimersByTimeAsync(0)
  expect(late.shown(item('a')).reactions).toEqual([group('👍', '@b:x')])
})

it('takes your own back itself, because the engine would send it once more', async () => {
  const {late, calls, look} = setUp({$a: [group('👍', '@c:x', ME)]})
  await look([item('a')], '$a')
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
  const {late, calls, look} = setUp({$a: [group('👍', ME)]})
  await look([item('a')], '$a')
  calls.redactReaction.mockRejectedValueOnce(new Error('offline'))
  await expect(late.takeBack(message('$a', '👍'), '👍')).rejects.toThrow('offline')
  expect(late.shown(item('a')).reactions).toEqual([group('👍', ME)])
})

it('doesn’t show your own again when only the answer was lost', async () => {
  const {late, calls, look, redact} = setUp({$a: [group('👍', ME)]})
  await look([item('a')])
  const answer = Promise.withResolvers<void>()
  calls.redactReaction.mockReturnValueOnce(answer.promise)
  const done = late.takeBack(message('$a', '👍'), '👍')
  redact(idOf('$a', '👍', ME))
  answer.reject(new Error('offline'))
  await expect(done).rejects.toThrow('offline')
  expect(late.shown(item('a')).reactions).toEqual([])
})

it('shows only what wasn’t taken back again, when two are on their way', async () => {
  const {late, calls, look} = setUp({$a: [group('👍', '@c:x', ME), group('🎉', ME)]})
  await look([item('a')], '$a')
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
  const {late, look} = setUp({$a: [group('👍', '@c:x')]})
  await look([item('a')], '$a')
  const deleted = item('a', {content: {kind: 'redacted'}})
  expect(late.shown(deleted)).toBe(deleted)
})

it('forgets those that are gone when it asks again', async () => {
  const reactions = {$a: [group('👍', '@c:x')]}
  const {late, look} = setUp(reactions)
  await look([item('a')], '$a')
  reactions.$a = []
  await look([item('a')], '$a')
  expect(late.shown(item('a')).reactions).toEqual([])
})
