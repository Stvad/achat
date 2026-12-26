import {expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createSearch} from './search'

type Asked = {query: string; order: string; offset: number; filter: {phrases: string[]; rooms: string[]}}
const setUp = (hits: (asked: Asked) => number) => {
  const messages = vi.fn(async (asked: Asked) => ({
    hits: Array.from({length: hits(asked)}, (_, i) => ({event_id: `$${asked.order}${asked.offset + i}`, room_id: '!r:x', sender: '@b:x', body: '', origin_server_ts: 0, matched: ['Lake']})),
  }))
  const {engine} = fakeEngine({search: {messages}, members: {list: async () => [{user_id: '@b:x', display_name: 'Bea'}]}})
  return {messages, search: createSearch({engine, rooms: () => [], onDispose: () => {}} as unknown as ChatCore)}
}

it('wants every word, and marks them all', async () => {
  const {search, messages} = setUp(() => 1)
  const {found} = await search.messages('the old lake', {roomId: '!r:x'})
  expect(messages).toHaveBeenCalledOnce()
  expect(messages.mock.calls[0][0]).toMatchObject({query: 'lake', order: 'recent', filter: {phrases: ['the', 'old'], rooms: ['!r:x']}})
  expect(found[0]).toMatchObject({senderName: 'Bea', matched: ['the', 'old', 'Lake']})
})

it('can show the time of a message whose server claims it was sent after the end of time', async () => {
  const {search, messages} = setUp(() => 1)
  messages.mockResolvedValue({hits: [{event_id: '$a', room_id: '!r:x', sender: '@b:x', body: '', origin_server_ts: Number.MAX_SAFE_INTEGER, matched: ['Lake']}]})
  const {found} = await search.messages('lake')
  expect(new Date(found[0].sentAt).getTime()).not.toBeNaN()
})

it('takes what nearly matches when nothing does, and goes on with that', async () => {
  const {search, messages} = setUp(({order, offset}) => (order === 'recent' ? 0 : offset ? 5 : 30))
  const first = await search.messages('lak')
  expect(first.found).toHaveLength(30)
  const second = await first.more!()
  expect(second.found[0].id).toBe('$rank30')
  expect(second.more).toBeNull()
  expect(messages.mock.calls.map(([{order}]) => order)).toEqual(['recent', 'rank', 'rank'])
})
