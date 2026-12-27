import fc from 'fast-check'
import {expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createShared} from './shared'

const ROOM = '!r:x'
const entry = (id: string, content: object, over: object = {}) => ({event_id: id, gallery_index: null, sender: '@b:x', timestamp: 5, content, ...over})
const file = (filename: unknown, over: object = {}) => ({kind: 'file', filename, source: 'mxc://x/y', mime: 'application/pdf', size: 3, ...over})
/** What the server has of `entry('$a', file(…))`. */
const written = (content: object, sender = '@b:x') => JSON.stringify({event_id: '$a', type: 'm.room.message', sender, content})
const PDF = {msgtype: 'm.file', body: 'a.pdf', url: 'mxc://x/y'}
const NOT_ENCRYPTED = {source: written(PDF), encrypted: false, original: null, encryption: null}
const VERIFIED = {encrypted: true, original: null, encryption: JSON.stringify({verification_state_now: 'Verified'})}
const start = (items: object[], {next = null, isEncrypted = true, source = async () => NOT_ENCRYPTED}: {next?: string | null; isEncrypted?: boolean | null; source?: () => Promise<object>} = {}) => {
  const attachments = vi.fn<(params: object) => Promise<object>>(async () => ({items, next_batch: next}))
  const eventSource = vi.fn<(params: object) => Promise<object>>(source)
  const {engine} = fakeEngine({rooms: {attachments}, timeline: {eventSource}, members: {list: async () => [{user_id: '@b:x', display_name: 'Bea'}]}})
  return {attachments, eventSource, shared: createShared({engine, rooms: () => [{room_id: ROOM, encrypted: isEncrypted}]} as unknown as ChatCore)}
}

it('gives photos and videos with what’s needed to show them', async () => {
  const {shared, attachments} = start([
    entry('$a', {kind: 'image', filename: 'lake.jpg', source: 'mxc://x/lake', mime: 'image/jpeg', width: 4, height: 3, blurhash: 'nonsense', thumbnail: null}),
    entry('$b', {kind: 'video', filename: 'swim.mp4', source: '{"url":"mxc://x/swim"}', mime: 'video/mp4', width: -1, height: 3, blurhash: null, thumbnail: 'mxc://x/small'}, {gallery_index: 1, sender: '@gone:x'}),
  ], {next: '5:$b'})
  const {items, more} = await shared.list(ROOM, 'photos', 2)
  expect(attachments).toHaveBeenCalledWith({room_id: ROOM, kind: 'media', limit: 2, from: null})
  expect(more).toBe(true)
  expect(items).toMatchObject([
    {id: '$a', eventId: '$a', roomId: ROOM, kind: 'm.image', body: 'lake.jpg', sender: '@b:x', senderName: 'Bea', sentAt: 5, attachment: {filename: 'lake.jpg', width: 4, height: 3, blurhash: null}, content: {source: 'mxc://x/lake'}, links: []},
    {id: '$b/1', eventId: '$b', kind: 'm.video', senderName: '@gone:x', attachment: {width: null}, content: {thumbnail: 'mxc://x/small'}},
  ])
})

it('goes on where the engine stops, which gives at most 200 at once', async () => {
  const {shared, attachments} = start([])
  const all = Array.from({length: 450}, (_, i) => entry(`$${i}`, file(`${i}.pdf`)))
  attachments.mockImplementation(async params => {
    const {limit, from} = params as {limit: number; from: string | null}
    const begin = Number(from ?? 0)
    const end = begin + Math.min(limit, 200)
    return {items: all.slice(begin, end), next_batch: end < all.length ? String(end) : null}
  })
  const some = await shared.list(ROOM, 'files', 430)
  expect([some.items.length, some.more]).toEqual([430, true])
  const every = await shared.list(ROOM, 'files', 1000)
  expect(every.more).toBe(false)
  expect(every.items.map(({body}) => body)).toEqual(all.map((_, i) => `${i}.pdf`))
})

it('leaves voice messages out of the files, but not other sounds', async () => {
  const sound = {mime: 'audio/ogg'}
  const {shared} = start([entry('$a', file('Voice message.ogg', sound)), entry('$b', file('song.ogg', sound)), entry('$c', file('Voice message.pdf'))])
  expect((await shared.list(ROOM, 'files', 9)).items.map(({body}) => body)).toEqual(['song.ogg', 'Voice message.pdf'])
})

it('gives addresses of the web, each once, and not those that only name a person or a room', async () => {
  const urls = ['https://example.com/boat', 'https://matrix.to/#/@b:x', 'javascript:alert(1)', 'mailto:b@example.com', 'https://example.com/boat', 'no address', 'http://example.org']
  const {shared} = start([entry('$a', {kind: 'link', urls, body: 'look'}), entry('$b', {kind: 'link', urls: ['https://matrix.to/#/@b:x'], body: 'Bea'})])
  expect((await shared.list(ROOM, 'links', 9)).items).toMatchObject([{id: '$a', links: ['https://example.com/boat', 'http://example.org/'], attachment: null}])
})

it('says whether an opened one can be trusted, as the chat would', async () => {
  const {shared, eventSource} = start([entry('$a', file('a.pdf'), {gallery_index: 2})])
  const [item] = (await shared.list(ROOM, 'files', 9)).items
  expect(await shared.trustIssue(item)).toEqual({text: 'Not encrypted', level: 'warning'})
  expect(eventSource).toHaveBeenCalledWith({room_id: ROOM, event_id: '$a', include_original: true})
})

it('has nothing to say about one that’s encrypted as usual', async () => {
  const {shared, eventSource} = start([entry('$a', file('a.pdf'))])
  eventSource.mockImplementation(async params => {
    const isWhole = (params as {include_original: boolean}).include_original // the engine leaves the rest out otherwise
    return {...VERIFIED, source: written(PDF), encryption: isWhole ? VERIFIED.encryption : null}
  })
  expect(await shared.trustIssue((await shared.list(ROOM, 'files', 9)).items[0])).toBeNull()
})

it('doesn’t take the server’s word for which message it found', async () => {
  const secret = (url: string, k = 'key') => ({url, key: {k, kty: 'oct'}, iv: 'iv==', hashes: {sha256: 'hash'}, v: 'v2'})
  const about = async (listed: string, found: string) => {
    const {shared} = start([entry('$a', file('a.pdf', {source: listed}))], {source: async () => ({...VERIFIED, source: found})})
    return (await shared.trustIssue((await shared.list(ROOM, 'files', 9)).items[0]))?.text ?? 'fine'
  }
  const [open, closed] = ['mxc://x/y', JSON.stringify({file: {...secret('mxc://x/y'), iv: 'iv'}})]
  expect(await about(open, written({url: open}))).toBe('fine')
  expect(await about(closed, written({file: secret('mxc://x/y')}))).toBe('fine')
  expect(await about(closed, written({itemtypes: [null, {url: 'mxc://x/other'}, {file: secret('mxc://x/y')}]}))).toBe('fine')
  for (const [listed, found] of [
    [closed, written({file: secret('mxc://x/other')})], [closed, written({file: secret('mxc://x/y', 'another')})], [closed, written({file: secret('mxc://x/y')}, '@c:x')],
    [closed, written({})], [closed, written({url: open})], [open, written({file: secret('mxc://x/y')})], [open, written({url: open, file: secret('mxc://x/other')})], [open, 'null'], [open, 'nonsense'],
  ]) expect(await about(listed, found)).toBe('Couldn’t check who sent this')
})

it('asks nothing about a room that isn’t encrypted, and admits when it couldn’t find out', async () => {
  const open = start([entry('$a', file('a.pdf'))], {isEncrypted: false})
  expect(await open.shared.trustIssue((await open.shared.list(ROOM, 'files', 9)).items[0])).toBeNull()
  expect(open.eventSource).not.toHaveBeenCalled()
  for (const isEncrypted of [true, null]) {
    const offline = start([entry('$a', file('a.pdf'))], {isEncrypted, source: async () => { throw new Error('offline') }})
    expect(await offline.shared.trustIssue((await offline.shared.list(ROOM, 'files', 9)).items[0])).toMatchObject({text: 'Couldn’t check who sent this'})
  }
})

it('takes anything a sender can write', async () => {
  const value = fc.oneof(fc.string(), fc.webUrl(), fc.integer(), fc.constant(null), fc.constantFrom('javascript:1', 'https://', 'audio/ogg', 'HTTPS://MATRIX.TO/#/x'))
  const content = fc.oneof(
    fc.record({kind: fc.constantFrom('image', 'video', 'file'), filename: value, source: value, mime: value, size: value, width: value, height: value, blurhash: value, thumbnail: value}),
    fc.record({kind: fc.constant('link'), urls: fc.array(value), body: value}),
  )
  await fc.assert(fc.asyncProperty(fc.array(content), async contents => {
    const {items} = await start(contents.map((each, i) => entry(`$${i}`, each))).shared.list(ROOM, 'links', 9)
    for (const {body, links, attachment} of items) {
      expect(typeof body).toBe('string')
      expect(attachment !== null || links.length > 0).toBe(true)
      for (const link of links) expect(link).toMatch(/^https?:\/\/(?!matrix\.to\/)/)
    }
  }))
})
