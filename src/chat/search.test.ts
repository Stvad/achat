import {expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createSearch} from './search'

type Asked = {query: string; order: string; offset: number; filter: {phrases: string[]; rooms: string[]}}
/** None is a photo. */
const attachments = async () => ({items: [] as object[], next_batch: null})
const setUp = (hits: (asked: Asked) => number) => {
  const messages = vi.fn(async (asked: Asked) => ({
    hits: Array.from({length: hits(asked)}, (_, i) => ({event_id: `$${asked.order}${asked.offset + i}`, room_id: '!r:x', sender: '@b:x', body: '', origin_server_ts: 0, matched: ['Lake']})),
  }))
  const {engine} = fakeEngine({search: {messages}, rooms: {attachments}, members: {list: async () => [{user_id: '@b:x', display_name: 'Bea'}]}})
  return {messages, search: createSearch({engine, rooms: () => [], onDispose: () => {}} as unknown as ChatCore)}
}

it('wants every word, and marks them all', async () => {
  const {search, messages} = setUp(() => 1)
  const {found} = await search.messages('the old lake', {roomId: '!r:x'})
  expect(messages).toHaveBeenCalledOnce()
  expect(messages.mock.calls[0][0]).toMatchObject({query: 'lake', order: 'recent', filter: {phrases: ['the', 'old'], rooms: ['!r:x']}})
  expect(found[0]).toMatchObject({from: 'Bea', matched: ['the', 'old', 'Lake']})
})

it('says who wrote what, unless the name of the chat does', async () => {
  const hit = (sender: string, room_id: string) => ({event_id: `${sender}${room_id}`, room_id, sender, body: '', origin_server_ts: 0, matched: []})
  const messages = async () => ({hits: ['!r:x', '!dm:x'].flatMap(id => ['@me:x', '@b:x', '@c:x'].map(sender => hit(sender, id))).concat(hit('@c:x', '!posing:x'))})
  const {engine} = fakeEngine({search: {messages}, rooms: {attachments}, members: {list: async () => [{user_id: '@b:x', display_name: 'Bea'}, {user_id: '@c:x', display_name: 'Cy'}]}})
  const rooms = () => [{room_id: '!r:x', display_name: 'Lake house', is_direct: false, direct_targets: []}, {room_id: '!dm:x', display_name: 'Bea', is_direct: true, direct_targets: ['@b:x']},
    {room_id: '!posing:x', display_name: 'Bea', is_direct: true, direct_targets: ['@c:x']}]
  const {found} = await createSearch({engine, userId: '@me:x', rooms, onDispose: () => {}} as unknown as ChatCore).messages('lake')
  expect(found.map(({roomName, from}) => [roomName, from])).toEqual([['Lake house', 'You'], ['Lake house', 'Bea'], ['Lake house', 'Cy'], ['Bea', 'You'], ['Bea', null], ['Bea', 'Cy'], ['Bea', 'Cy']])
})

it('can show the time of a message whose server claims it was sent after the end of time', async () => {
  const {search, messages} = setUp(() => 1)
  messages.mockResolvedValue({hits: [{event_id: '$a', room_id: '!r:x', sender: '@b:x', body: '', origin_server_ts: Number.MAX_SAFE_INTEGER, matched: ['Lake']}]})
  const {found} = await search.messages('lake')
  expect(new Date(found[0].sentAt).getTime()).not.toBeNaN()
})

it('doesn’t give the name of a photo or video that its sender hid', async () => {
  const media = (event_id: string, ...contents: object[]) => contents.map(content => ({event_id, content}))
  const photo = (filename: string, spoiler: string | null) => ({kind: 'image', filename, spoiler})
  const all: Record<string, object[]> = {
    $hidden: media('$hidden', photo('lake.jpg', '')),
    $film: media('$film', {kind: 'video', filename: 'lake.mp4', spoiler: 'the end'}),
    $caption: media('$caption', photo('lake.jpg', '')),
    $shown: media('$shown', photo('lake.jpg', null)),
    $several: media('$several', photo('lake.jpg', null), photo('lake at night.jpg', '')),
    $text: media('$before', photo('lake.jpg', '')), // the engine goes on to the photo before it
  }
  const bodies: Record<string, string> = {
    $hidden: 'lake.jpg', $film: 'lake.mp4', $caption: 'at the lake.jpg\nlake.jpg', $shown: 'lake.jpg', $several: 'lake.jpg\nlake at night.jpg', $text: 'lake.jpg',
  }
  const asked = vi.fn(async ({from}: {from: string}) => ({items: all[/:(\S+) $/.exec(from)![1]], next_batch: null}))
  const messages = async () => ({hits: Object.entries(bodies).map(([event_id, body]) => ({event_id, room_id: '!r:x', sender: '@b:x', body, origin_server_ts: 7, matched: ['lake']}))})
  const {engine} = fakeEngine({search: {messages}, rooms: {attachments: asked}, members: {list: async () => []}})
  const {found} = await createSearch({engine, rooms: () => [], onDispose: () => {}} as unknown as ChatCore).messages('lake')
  expect(Object.fromEntries(found.map(({id, body}) => [id, body]))).toEqual({
    $hidden: 'Hidden photo', $film: 'Hidden video', $caption: 'at the lake.jpg\nHidden photo', $shown: 'lake.jpg', $several: 'lake.jpg\nHidden photo', $text: 'lake.jpg',
  })
  expect(asked).toHaveBeenCalledWith({room_id: '!r:x', kind: 'media', limit: 1, from: '7:$hidden '})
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
