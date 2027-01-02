import {expect, it, vi} from 'vitest'
import type {ExtensionPicture, Message} from './api'
import {keepFiles} from './codeFiles.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createExtensionFiles} from './extensionFiles'
import {createExtensionPictures, parsePictures} from './extensionPictures'
import {pictureOf} from './extensionPictures.testing'

const [ROOM, FIELD] = ['!a:x', 'dev.achat.extension.file']
const CODE = '/** @name Quiet */\nexport default () => []\n// End\n'
const WORDS = `An extension for achat:\n\n\`\`\`\n${CODE}\`\`\``
const [ONE, TWO] = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6, 7])]
type Content = Record<string, unknown>
const setUp = (encrypted: boolean | null = true) => {
  const server = keepFiles()
  const messages: Content[] = []
  const sendRawEvent = vi.fn(async ({content}: {content: Content}) => `$${messages.push(content) - 1}`)
  const found = {sender: '@bob:x', encrypted: encrypted !== false, encryption: JSON.stringify({verification_state_now: 'Verified'})}
  const eventSource = vi.fn(async ({event_id: id}: {event_id: string}) => ({source: JSON.stringify({sender: found.sender, content: messages[Number(id.slice(1))]}), encrypted: found.encrypted, encryption: found.encryption}))
  const core = {engine: {...server, ...fakeEngine({messages: {sendRawEvent}, timeline: {eventSource}}).engine}, rooms: () => [{room_id: ROOM, encrypted}]} as unknown as ChatCore
  const files = createExtensionFiles(core)
  const message = (nth = 0, over: object = {}): Message => {
    const {msgtype, body, url, file} = messages[nth] as {msgtype: string; body: string; url?: string; file?: object}
    return {roomId: ROOM, eventId: `$${nth}`, kind: msgtype, body, senderId: '@bob:x', trustIssue: null, attachment: msgtype === 'm.file' ? {filename: 'x.js', mime: 'text/javascript'} : null, content: {source: url ?? JSON.stringify({file})}, ...over} as unknown as Message
  }
  const on = async (bytes: Uint8Array<ArrayBuffer>, more: Parameters<typeof pictureOf>[2] = {}) => pictureOf(bytes, await server.putFile(bytes), more)
  return {server, messages, found, eventSource, files, message, on, pictures: createExtensionPictures(core, files)}
}
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())

it.each([true, null, false])('go along once more, encrypted where the conversation isn’t known not to be (%s), and come back from a text and from a file', async encrypted => {
  const {pictures, files, server, messages, message, on} = setUp(encrypted)
  const before = [await on(ONE, {caption: 'Seeds'}), await on(TWO, {isEarlier: true})]
  const copies = await pictures.copy(before, ROOM)
  expect(copies).toMatchObject([{caption: 'Seeds', w: 390, h: 844}, {isEarlier: true}])
  expect(copies.map(({url, file}) => [url !== undefined, file !== undefined])).toEqual([0, 1].map(() => [encrypted === false, encrypted !== false]))
  expect([...server.files.values()].slice(2).some(bytes => bytes.join() === ONE.join())).toBe(encrypted === false)
  await pictures.send(ROOM, WORDS, copies)
  await files.send(ROOM, {source: CODE, words: 'An extension', pictures: copies})
  expect(messages).toMatchObject([{msgtype: 'm.text', body: WORDS, [FIELD]: {pictures: copies}}, {msgtype: 'm.file', [FIELD]: {name: 'Quiet', pictures: copies}}])
  for (const nth of [0, 1]) {
    const found = await pictures.in(message(nth))
    expect(found).toEqual(copies)
    expect(await Promise.all(found.map(async picture => bytesOf(await pictures.load(picture))))).toEqual([ONE, TWO])
  }
  expect((await files.load(message(1))).source).toBe(CODE)
})

it('are only drawn as what they are, and only if they’re what the message says', async () => {
  const {pictures, server, on} = setUp(false)
  const picture = await on(ONE, {mimetype: 'image/webp'})
  expect((await pictures.load(picture)).type).toBe('image/webp')
  await pictures.load(picture)
  expect(server.getFile, 'the same one again').toHaveBeenCalledOnce()
  await expect(pictures.load({...picture, hash: 'a'.repeat(64)})).rejects.toThrow()
  await expect(pictures.load({...await on(TWO), size: 9})).rejects.toThrow()
  server.files.clear()
  const lost = {...picture, url: 'mxc://one.example/lost'} as ExtensionPicture
  await expect(pictures.load(lost)).rejects.toThrow()
  await expect(pictures.load(lost), 'and it’s asked for anew').rejects.toThrow()
  expect(server.getFile).toHaveBeenCalledTimes(5)
})

it('goes without one that can’t be had, and sends nothing of what was called off', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {pictures, server, on} = setUp()
  const [lost, there] = [await on(ONE), await on(TWO, {caption: 'Here'})]
  server.files.delete(lost.url!)
  const onLeftOut = vi.fn()
  expect(await pictures.copy([lost, there], ROOM, {onLeftOut})).toMatchObject([{caption: 'Here'}])
  expect(onLeftOut.mock.calls).toEqual([['lost']])
  const over = new AbortController()
  over.abort(new Error('called off'))
  await expect(pictures.copy([there], ROOM, {signal: over.signal})).rejects.toThrow('called off')
})

it('are only those of the very message on the screen, whatever the server gives for it', async () => {
  const {pictures, messages, message, found, on, eventSource} = setUp()
  await pictures.send(ROOM, WORDS, [await on(ONE)])
  const [sent] = messages
  const asked = async (over: object = {}) => {
    messages.push({...sent, ...over})
    return (await pictures.in({...message(messages.length - 1), body: WORDS})).length
  }
  expect(await asked()).toBe(1)
  expect(await asked({body: WORDS.replace('[]', '[1]')}), 'with other code').toBe(0)
  expect(await asked({body: `${WORDS}\n\n${WORDS}`}), 'with more code').toBe(0)
  found.encrypted = false
  expect(await asked(), 'less sure than the one on the screen').toBe(0)
  Object.assign(found, {encrypted: true, sender: '@evil:x'})
  expect(await asked(), 'by somebody else').toBe(0)
  eventSource.mockClear()
  expect(await pictures.in({...message(), body: 'Hello'}), 'without an extension, nobody asks').toEqual([])
  expect(await pictures.in(message(0, {eventId: null}))).toEqual([])
  expect(eventSource).not.toHaveBeenCalled()
})

it('asks once for each message, and again after it couldn’t be found out', async () => {
  const {pictures, message, eventSource, on} = setUp()
  await pictures.send(ROOM, WORDS, [await on(ONE)])
  eventSource.mockRejectedValueOnce(new Error('offline'))
  await expect(pictures.in(message())).rejects.toThrow('offline')
  await Promise.all([pictures.in(message()), pictures.in(message())])
  expect(eventSource).toHaveBeenCalledTimes(2)
})

it('goes without one that hangs, on its way here or out again', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {pictures, server, on} = setUp()
  const all = [await on(ONE), await on(TWO, {caption: 'Here'})]
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  for (const [nth, hang] of [() => server.getFile.mockReturnValueOnce(new Promise(() => {})), () => server.putFile.mockReturnValueOnce(new Promise(() => {}))].entries()) {
    hang()
    const copying = pictures.copy(all, ROOM)
    await vi.waitFor(() => expect(server.files.size, 'the other one has gone out').toBe(3 + nth))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await copying).toHaveLength(1)
  }
  vi.useRealTimers()
})

it('go along in place of the formatted text, and stay away if the text gets too long with them all the same', async () => {
  const {pictures, messages, on} = setUp()
  const [picture, onLeftOut] = [await on(ONE, {caption: 'x'.repeat(200)}), vi.fn()]
  for (const length of [10, 22_300, 44_500]) await pictures.send(ROOM, WORDS.replace('[]', `['${'x'.repeat(length)}']`), [picture], {onLeftOut})
  expect(messages.map(content => ['formatted_body' in content, FIELD in content])).toEqual([[true, true], [false, true], [false, false]])
  expect(onLeftOut.mock.calls).toEqual([['long']])
})

it('leaves out what can’t be one, whoever wrote it, and everything that isn’t needed of the rest', async () => {
  const good = await pictureOf(ONE)
  const key = {k: 'a'.repeat(43)}
  const file = {url: 'mxc://x/a', key, iv: 'a'.repeat(22), hashes: {sha256: 'a'.repeat(43)}, v: 'v2'}
  const {url: _, ...about} = good // eslint-disable-line @typescript-eslint/no-unused-vars
  for (const odd of [
    {size: 1_000_001}, {size: 0}, {hash: 'x'}, {url: 'https://x/a'}, {url: undefined}, {mimetype: 'image/svg+xml'}, {mimetype: 'image/gif'}, {mimetype: undefined}, {w: 0}, {h: 1.5}, {w: 20_001}, {h: '9'},
    {file: {...file, url: 'x'}}, {file: {...file, iv: 7}}, {file: {...file, key: null}}, {file: {...file, key: {k: 'a'.repeat(101)}}}, {file: {...file, hashes: {}}},
  ]) expect(parsePictures([{...good, ...odd}]), JSON.stringify(odd)).toEqual([])
  for (const odd of [null, undefined, 'x', {0: good, length: 1}]) expect(parsePictures(odd)).toEqual([])
  expect(parsePictures([null, {...good, size: 1_000_000, more: 'x'}])).toEqual([{...good, size: 1_000_000}])
  expect(parsePictures([{...about, file: {...file, key: {...key, more: 'x'}, more: 'x'}}])).toEqual([{...about, file: {...file, key: {kty: 'oct', alg: 'A256CTR', key_ops: ['encrypt', 'decrypt'], ext: true, ...key}}}])
  expect(parsePictures(Array(9).fill(good))).toHaveLength(4)
  const captionOf = (caption: unknown) => parsePictures([{...good, caption}])[0].caption
  expect([captionOf('x'.repeat(200)), captionOf('x'.repeat(201)), captionOf(' '), captionOf(7), captionOf('a\ud800')]).toEqual(['x'.repeat(200), undefined, undefined, undefined, 'a\ufffd'])
  expect([true, 'yes', false].map(isEarlier => parsePictures([{...good, isEarlier}])[0].isEarlier)).toEqual([true, undefined, undefined])
})
