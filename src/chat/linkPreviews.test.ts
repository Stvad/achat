import {expect, it, vi} from 'vitest'
import type {TimelineItemView, UrlPreviewView} from '@/engine/generated/protocol'
import {fakeEngine, item} from './engine.testing'
import {createLinkPreviews} from './linkPreviews'

const ROOM = '!r:x'
const FILE = {url: 'mxc://x/secret', key: {k: 'k'}, iv: 'iv', hashes: {sha256: 'h'}, v: 'v2'}
/** As the engine reads one that names an address in the text. */
const read = (over: Partial<UrlPreviewView> = {}) => ({url: 'https://example.org/post', title: 'A post', description: 'About it', site_name: null, image: null, ...over}) as UrlPreviewView
const withPreviews = (previews: readonly UrlPreviewView[], over: object = {}) => item('m', {bundled_link_previews: previews, ...over})
const html = (words: string) => ({content: {kind: 'message', msgtype: 'text', body: '', html: words, edited: false}})

/** What's stored on the device. */
let stored: unknown[]
const start = (events: () => Promise<unknown[]> = async () => stored) => {
  const asked = vi.fn(events)
  const changed = vi.fn(async () => {})
  const {of} = createLinkPreviews({engine: fakeEngine({timeline: {events: asked}}).engine, changed})
  return {of: (one: TimelineItemView) => of(ROOM, one), asked, changed}
}
const urlsOf = (previews: readonly {url: string}[]) => previews.map(({url}) => url)

it('has what the engine read, on one line each', () => {
  const [preview] = start().of(withPreviews([read({title: ' A\n\u202Epost ', description: 'About\tit', image: 'mxc://x/small'})]))
  expect(preview).toMatchObject({url: 'https://example.org/post', title: 'A post', description: 'About it', picture: {kind: 'm.image', roomId: ROOM, address: 'mxc://x/small', content: {source: 'mxc://x/small'}}})
})

it('has the picture of an encrypted chat as the engine wants it', () => {
  const source = JSON.stringify({file: FILE})
  expect(start().of(withPreviews([read({image: source})]))[0].picture).toMatchObject({address: FILE.url, content: {source}})
})

it('leaves out pictures from anywhere but Matrix', () => {
  expect(start().of(withPreviews([read({image: 'https://example.org/a.png'})]))[0].picture).toBeNull()
})

it.each([
  ['it has only an address', {title: null, description: null}],
  ['there’s nothing to see in it', {title: '\u200B', description: ' '}],
  ['it’s for another app', {url: 'mailto:a@example.org'}],
  ['it would run something', {url: 'javascript:alert(1)'}],
  ['it’s no address', {url: 'example'}],
  ['no computer has such a long name', {url: `https://${'a.'.repeat(200)}example.org`}],
])('leaves one out if %s', (_, over) => {
  expect(start().of(withPreviews([read(over)]))).toEqual([])
})

it('cuts long words short, and has only a few', () => {
  const previews = start().of(withPreviews(Array.from({length: 9}, (_, i) => read({url: `https://example.org/${i}`, title: '🙂'.repeat(5000), description: 'b'.repeat(5000)}))))
  expect(urlsOf(previews)).toEqual([0, 1, 2].map(i => `https://example.org/${i}`))
  expect([...previews[0].title].length).toBeLessThan(200)
  expect(previews[0].title).toMatch(/^🙂+…$/u)
  expect(previews[0].description.length).toBeLessThan(400)
})

it('has each address once', () => {
  expect(start().of(withPreviews([read(), read({url: 'https://EXAMPLE.org/post'})]))).toHaveLength(1)
})

it('tells nothing of an address that the sender hid', () => {
  const shown = '<a href="https://example.org/post">here</a>'
  const hidden = '<span data-mx-spoiler><a href="https://example.org/secret">there</a></span>'
  const previews = [read(), read({url: 'https://example.org/secret'})]
  expect(urlsOf(start().of(withPreviews(previews, html(`${shown} ${hidden}`))))).toEqual(['https://example.org/post'])
  expect(start().of(withPreviews(previews, html(shown)))).toHaveLength(2)
})

it.each(['unable_to_decrypt', 'redacted', 'sticker'])('has none for what has no words (%s)', async kind => {
  const {of, asked} = start()
  expect(of(withPreviews([read()], {content: {kind}}))).toEqual([])
  expect(of(leftOut({content: {kind}}))).toEqual([])
  await moment()
  expect(asked).not.toHaveBeenCalled()
})

// Bridges don't say which address in the text it's about, and then the engine says only that there's nothing to show.
const fromBridge = (over: object = {}) => ({'og:url': 'https://example.org/post', 'og:title': 'A post', 'og:description': 'About it', ...over})
const event = (previews: unknown, over: object = {}) => ({event_id: '$m', type: 'm.room.message', content: {msgtype: 'm.text', body: 'look', 'com.beeper.linkpreviews': previews}, ...over})
const leftOut = (over: object = {}) => withPreviews([], {link_previews_removed: true, ...over})

it('finds those of a bridge on the device, once', async () => {
  const {of, asked, changed} = start()
  stored = [event([fromBridge({'beeper:image:encryption': FILE})])]
  const one = leftOut()
  expect(of(one)).toEqual([])
  expect(of(one)).toEqual([])
  await vi.waitFor(() => expect(changed).toHaveBeenCalledExactlyOnceWith(ROOM))
  expect(of(one)).toMatchObject([{url: 'https://example.org/post', title: 'A post', description: 'About it', picture: {address: FILE.url, content: {source: JSON.stringify({file: FILE})}}}])
  expect(asked).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({room_id: ROOM}))
})

it('looks once for all that come together', async () => {
  const {of, asked, changed} = start()
  stored = ['a', 'b'].map(id => event([fromBridge()], {event_id: `$${id}`}))
  const both = ['a', 'b'].map(id => leftOut({event_id: `$${id}`}))
  both.forEach(of)
  await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce())
  expect(both.map(one => of(one).length)).toEqual([1, 1])
  expect(asked).toHaveBeenCalledOnce()
})

/** A look begins a moment after it's asked for. */
const moment = () => new Promise(resolve => setTimeout(resolve))
/** What comes of it after looking. */
const found = async (previews: unknown, {about = leftOut(), ...over}: {about?: TimelineItemView; content?: object} = {}) => {
  stored = [event(previews, over)]
  const {of, asked} = start()
  of(about)
  await vi.waitFor(() => expect(asked).toHaveBeenCalled())
  await moment()
  return of(about)
}

it('has the picture also if it isn’t encrypted', async () => {
  expect((await found([fromBridge({'og:image': 'mxc://x/small'})]))[0].picture).toMatchObject({address: 'mxc://x/small'})
  expect((await found([fromBridge({'og:image': 'https://example.org/a.png'})]))[0].picture).toBeNull()
  expect((await found([fromBridge({'og:image': 'mxc://x/small', 'beeper:image:encryption': {...FILE, url: 'https://example.org/a.png'}})]))[0].picture).toBeNull()
})

it('goes by the standard’s list if there are both', async () => {
  const content = {msgtype: 'm.text', body: '', 'm.url_previews': [], 'com.beeper.linkpreviews': [fromBridge()]}
  expect(await found(null, {content})).toEqual([])
  expect(await found(null, {content: {...content, 'm.url_previews': [fromBridge({'og:title': 'New'})]}})).toMatchObject([{title: 'New'}])
})

it('leaves out one that names an address, which the engine didn’t find in the text', async () => {
  expect(await found([fromBridge({matched_url: 'https://example.org/post'})])).toEqual([])
  expect(await found([fromBridge({'matrix:matched_url': 'https://example.org/post'})])).toEqual([])
  expect(await found([fromBridge({matched_url: ''})])).toHaveLength(1)
})

it('looks again only for a message that wasn’t stored yet', async () => {
  const {of, asked, changed} = start()
  stored = [event([])]
  of(leftOut())
  of(leftOut({event_id: '$later'}))
  await moment()
  expect(changed).not.toHaveBeenCalled()
  of(leftOut()) // as after a reaction to it: then it's another object
  await moment()
  expect(asked).toHaveBeenCalledOnce()
  stored = [event([]), event([fromBridge()], {event_id: '$later'})]
  const later = leftOut({event_id: '$later'})
  of(later)
  await moment()
  expect([asked.mock.calls.length, changed.mock.calls.length, of(later).length]).toEqual([2, 1, 1])
})

it('doesn’t ask again at each look for a message that isn’t stored', async () => {
  const {of, asked} = start()
  stored = []
  const one = leftOut()
  for (let i = 0; i < 3; i++) {
    of(one)
    await moment()
  }
  expect(asked).toHaveBeenCalledOnce()
})

it('doesn’t look for the previews of an edit, which the stored message doesn’t have', async () => {
  const {of, asked} = start()
  of(leftOut({content: {kind: 'message', msgtype: 'text', body: 'look', html: 'look', edited: true}}))
  await moment()
  expect(asked).not.toHaveBeenCalled()
})

it('doesn’t look for a message that has none', async () => {
  const {of, asked} = start()
  expect(of(item('m'))).toEqual([])
  await moment()
  expect(asked).not.toHaveBeenCalled()
})

it('goes on without them if looking fails', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {of, changed} = start(async () => { throw new Error('no') })
  of(leftOut())
  await vi.waitFor(() => expect(warn).toHaveBeenCalled())
  expect(changed).not.toHaveBeenCalled()
  warn.mockRestore()
})
