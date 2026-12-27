import {expect, it, vi} from 'vitest'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createReactions} from './reactions'

const RECENT = {type: 'account_data_changed', event_type: 'm.recent_emoji'}

const start = (accountData: () => Promise<unknown>, {takeBack = async () => false, react = async () => {}} = {}) => {
  const {engine, emit, listeners} = fakeEngine({account: {data: accountData}, messages: {react}})
  const endings: (() => void)[] = []
  const changed = vi.fn(async () => {})
  return {reactions: createReactions({engine, changed, rooms: () => [], onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore, {takeBack}), emit, listeners, changed, end: () => endings.forEach(act => act())}
}

it('reads what was used last, and again when it changes', async () => {
  let saved: unknown = null
  const {reactions, emit, listeners, changed, end} = start(async () => saved)
  expect(reactions.recent()).toBeNull()
  await vi.waitFor(() => expect(reactions.recent()).toEqual([]))
  saved = {recent_emoji: [{emoji: '🎉', total: 2}, {emoji: 5}, null, 'x', {emoji: '👍', total: 9}]}
  emit(RECENT)
  await vi.waitFor(() => expect(reactions.recent()).toEqual(['🎉', '👍']))
  expect(changed).toHaveBeenCalledTimes(2)
  end()
  expect(listeners.size).toBe(0)
})

it('keeps what it knows when reading fails', async () => {
  const answers = [async () => ({recent_emoji: [{emoji: '🎉', total: 1}]}), async () => { throw new Error('offline') }]
  const accountData = vi.fn(() => answers.shift()!())
  const {reactions, emit} = start(accountData)
  await vi.waitFor(() => expect(reactions.recent()).toEqual(['🎉']))
  emit(RECENT)
  await Promise.allSettled(accountData.mock.results.map(({value}) => value as Promise<unknown>))
  expect(accountData).toHaveBeenCalledTimes(2)
  expect(reactions.recent()).toEqual(['🎉'])
})

it('ignores an answer that a later one has overtaken', async () => {
  const answers: ((emoji: string) => void)[] = []
  const accountData = vi.fn(() => new Promise(resolve => answers.push(emoji => resolve({recent_emoji: [{emoji, total: 1}]}))))
  const {reactions, emit} = start(accountData)
  emit(RECENT)
  answers[1]('👏')
  await vi.waitFor(() => expect(reactions.recent()).toEqual(['👏']))
  answers[0]('🎉')
  await accountData.mock.results[0].value
  expect(reactions.recent()).toEqual(['👏'])
})

it('takes a late answer when the one asked for after it failed', async () => {
  const {promise: late, resolve: answer} = Promise.withResolvers<unknown>()
  const accountData = vi.fn().mockReturnValueOnce(late).mockRejectedValue(new Error('offline'))
  const {reactions, emit} = start(accountData)
  emit(RECENT)
  answer({recent_emoji: [{emoji: '🎉', total: 1}]})
  await vi.waitFor(() => expect(reactions.recent()).toEqual(['🎉']))
})

it('doesn’t send one again that only had to be taken back', async () => {
  const react = vi.fn(async () => {})
  const takeBack = vi.fn(async () => true)
  const {reactions} = start(async () => null, {takeBack, react})
  const message = {roomId: '!r:x', eventId: '$a', status: 'sent'} as unknown as Message
  await reactions.toggle(message, '👍')
  expect(takeBack).toHaveBeenCalledWith(message, '👍')
  expect(react).not.toHaveBeenCalled()
  takeBack.mockResolvedValue(false)
  await reactions.toggle(message, '👍')
  expect(react).toHaveBeenCalledWith({room_id: '!r:x', event_id: '$a', key: '👍'})
})
