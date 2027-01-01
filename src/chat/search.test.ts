import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createSearch} from './search'

type Asked = {query: string; order: string; offset: number; filter: {phrases: string[]; rooms: string[]; has: string[]}}
const setUp = (hits: (asked: Asked) => number) => {
  const messages = vi.fn(async (asked: Asked) => ({
    hits: Array.from({length: hits(asked)}, (_, i) => ({event_id: `$${asked.order}${asked.offset + i}`, room_id: '!r:x', sender: '@b:x', body: '', origin_server_ts: 0, matched: ['Lake']})),
  }))
  // None is a photo.
  const {engine} = fakeEngine({search: {messages: async (asked: Asked) => (asked.filter.has.length ? {hits: []} : messages(asked))}, members: {list: async () => [{user_id: '@b:x', display_name: 'Bea'}]}})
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
  const {engine} = fakeEngine({search: {messages}, rooms: {attachments: async () => ({items: []})}, members: {list: async () => [{user_id: '@b:x', display_name: 'Bea'}, {user_id: '@c:x', display_name: 'Cy'}]}})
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

type Found = [id: string, body: string, ...content: object[]]
/** Search among these. `inMedia` is what the engine finds when asked for photos and videos alone. */
const among = async (all: readonly Found[], inMedia: readonly Found[]) => {
  const toHits = (those: readonly Found[]) => ({hits: those.map(([event_id, body]) => ({event_id, room_id: '!r:x', sender: '@b:x', body, origin_server_ts: 7, matched: ['lake']}))})
  const messages = vi.fn(async ({filter: {has}}: Asked) => toHits(has.length ? inMedia : all))
  const attachments = vi.fn(async ({from}: {from: string}) => {
    // Of one that has none the engine gives those of the photo before it.
    const [id, , ...contents] = all.find(([event, , content]) => content && from === `7:${event} `) ?? ['$before', '', photo('lake.jpg', '')]
    return {items: contents.map(content => ({event_id: id, content}))}
  })
  const {engine} = fakeEngine({search: {messages}, rooms: {attachments}, members: {list: async () => []}})
  const {found} = await createSearch({engine, rooms: () => [], onDispose: () => {}} as unknown as ChatCore).messages('lake')
  return {messages, attachments, bodies: found.map(({body}) => body)}
}
const photo = (filename: string, spoiler: string | null) => ({kind: 'image', filename, spoiler})

it('doesn’t give the name of a photo or video that its sender hid', async () => {
  const media: Found[] = [
    ['$hidden', 'lake.jpg', photo('lake.jpg', '')],
    ['$film', 'lake.mp4', {kind: 'video', filename: 'lake.mp4', spoiler: 'the end'}],
    ['$caption', 'at the lake.jpg\nlake.jpg', photo('lake.jpg', '')],
    ['$shown', 'lake.jpg', photo('lake.jpg', null)],
    ['$several', 'lake.jpg\nlake at night.jpg', photo('lake.jpg', null), photo('lake at night.jpg', '')],
  ]
  const {messages, attachments, bodies} = await among([...media, ['$text', 'lake.jpg']], media)
  expect(bodies).toEqual(['Hidden photo', 'Hidden video', 'at the lake.jpg\nHidden photo', 'lake.jpg', 'lake.jpg\nHidden photo', 'lake.jpg'])
  expect(messages.mock.calls[1][0]).toMatchObject({offset: 0, filter: {has: ['image', 'video'], after_ts: 7, before_ts: 7}})
  expect(attachments).toHaveBeenCalledTimes(media.length)
})

it('looks at every result when there may be more photos than the engine said', async () => {
  const others = Array.from({length: 30}, (_, i): Found => [`$other${i}`, 'lake.jpg', photo('lake.jpg', null)])
  const {bodies} = await among([['$hidden', 'lake.jpg', photo('lake.jpg', '')], ['$text', 'lake.jpg']], others)
  expect(bodies).toEqual(['Hidden photo', 'lake.jpg'])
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

describe('when a search may find something else', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const coverage = {state: 'complete', documents: 7, rooms_pending: 0, rooms_failed: 0}
  const open = () => {
    const {engine, emit} = fakeEngine({search: {coverage: async () => coverage}})
    const changed = vi.fn()
    const ends: (() => void)[] = []
    const search = createSearch({engine, rooms: () => [], changed, onDispose: (act: () => void) => ends.push(act)} as unknown as ChatCore)
    return {search, changed, news: () => emit({type: 'room_list_diff', diffs: []}), learn: () => emit({type: 'search_coverage', coverage}), end: () => ends.forEach(act => act())}
  }

  it('says so a moment after each thing that came in, but not for each of many, and when the index says it', async () => {
    const {search, changed, news, learn} = open()
    search.index()
    await vi.advanceTimersByTimeAsync(0)
    expect(search.index()).toEqual({reach: 'everything', messages: 7, changes: 1})
    changed.mockClear()
    news()
    await vi.advanceTimersByTimeAsync(2900)
    for (let n = 0; n < 5; n++) news()
    expect(changed, 'the index may not have the first yet').not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2900)
    expect(search.index()!.changes, 'nor the others').toBe(2)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(search.index()!.changes).toBe(3)
    expect(changed).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(search.index()!.changes, 'once more, if the index was held up').toBe(4)
    learn()
    expect(search.index()!.changes).toBe(5)
  })

  it('does nothing for that while nobody has searched, nor after the end', async () => {
    const {search, changed, news, learn, end} = open()
    learn()
    changed.mockClear()
    news()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(changed).not.toHaveBeenCalled()
    search.index()
    await vi.advanceTimersByTimeAsync(0)
    changed.mockClear()
    news()
    end()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(changed).not.toHaveBeenCalled()
  })
})
