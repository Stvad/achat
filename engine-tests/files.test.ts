// Files that go before their message, as small ones always do: without a connection, refused, broken off, cancelled. How the bar and the lines look is in
// src/features/media/uploadBar.test.ts and src/features/unsent.test.tsx.
import {describe, expect, it} from 'vitest'
import {jpeg as fromParis} from '../src/chat/photos.testing.ts'
import {soon} from './achat.ts'
import {fileOf, sendingFiles} from './sendingFiles.ts'
import {decrypted, type EncryptedFile} from './shared.ts'
import {isUpload, refusal} from './together.ts'

describe('without a connection', () => {
  it('keeps files and voice messages over a restart, and sends them once, in order, a photo without its place', async () => {
    const {start, open, contents, phone, bob, roomId} = await sendingFiles()
    const before = await open()
    await soon(async () => expect(await before.chat.attachments.limit()).toBeGreaterThan(0))
    phone.network.setOnline(false)
    await before.stop()

    const offline = await start()
    await offline.chat.attachments.send(roomId, {file: new File([fromParis as Uint8Array<ArrayBuffer>], 'paris.jpg', {type: 'image/jpeg'}), caption: 'from the tower'})
    await offline.say('and after it')
    await offline.chat.attachments.send(roomId, {file: new File(['hm'], 'Voice message.webm', {type: 'audio/webm'}), voice: {durationMs: 2000, waveform: [0, 1]}})
    await soon(() => expect(offline.chat.messages(roomId).slice(-3).map(({kind, status}) => [kind, status])).toEqual([['m.image', 'waiting'], ['m.text', 'sending'], ['m.audio', 'sending']]))
    expect([offline.chat.outbox.failed(roomId), offline.chat.room(roomId)?.unsent]).toEqual([[], 'waits'])
    offline.cutOff()

    const again = await start()
    await soon(() => expect(again.chat.messages(roomId).filter(({mine}) => mine)).toHaveLength(3))
    phone.network.setOnline(true)
    const said = () => contents().filter(({body}) => body !== 'written before achat existed').map(({msgtype}) => msgtype)
    await soon(() => expect(said().filter(Boolean)).toEqual(['m.image', 'm.text', 'm.audio']))
    const photo = await decrypted(bob, contents().find(({body}) => body === 'from the tower')!.file as EncryptedFile)
    expect(photo.includes('2026:12:25 10:11:12')).toBe(true)
    expect(photo.equals(Buffer.from(fromParis)), 'without the place').toBe(false)
  })

  it('takes out one that waits, and what was written after it goes on', async () => {
    const {open, got, phone} = await sendingFiles()
    const {chat, sendFile, say, find, stops} = await open()
    phone.network.setOnline(false)
    await sendFile('regret.bin', 1000)
    await say('not held up')
    await soon(() => expect(find('regret.bin')?.status).toBe('waiting'))
    await chat.outbox.drop(find('regret.bin')!)
    await stops('regret.bin')
    phone.network.setOnline(true)
    await soon(() => expect(got('not held up')).toBe(1))
    expect(got('regret.bin')).toBe(0)
  })
})

it('goes by what the server said before if the connection hangs when it’s asked how large a file may be', async () => {
  const {open, got, hold} = await sendingFiles()
  const before = await open()
  const limit = await soon(async () => {
    const known = await before.chat.attachments.limit()
    if (known === null) throw new Error('Nobody knows')
    return known
  })
  await before.stop()
  hold(({url}) => /\/media\/(v\d+\/)?config$/.test(url))
  const {chat, sendFile} = await open()
  expect(await chat.attachments.refusal({name: 'film.mp4', type: 'video/mp4', size: limit + 1} as File)).toMatch(/^film.mp4 is too large. This server takes up to \d+ MB.$/)
  await sendFile('small.bin', 1000)
  await soon(() => expect(got('small.bin')).toBe(1))
})

// Where the server can't give an address before it has the file, or somebody on another server would get it.
describe('the file first', () => {
  it('names one that the server refuses, in a thread too, and giving it up lets the rest go, also after a restart', async () => {
    const {open, got, withoutAddresses, bob, roomId} = await sendingFiles()
    const {event_id: root} = await bob.sendTextMessage(roomId, 'where to?')
    const before = await open()
    withoutAddresses(async (request, send) => (isUpload(request) ? refusal(413, 'M_TOO_LARGE') : send(request)))
    await before.sendFile('hike.bin', 3e6)
    await before.say('look at this')
    const failed = ({chat}: typeof before) => chat.outbox.failed(roomId).map(({body, threadId, notSentBecause}) => [body, threadId, notSentBecause])
    await soon(() => expect(failed(before)).toEqual([['hike.bin', null, 'It’s larger than the server takes']]))
    expect([before.chat.outbox.isHeldUp(roomId), got('look at this')]).toEqual([true, 0])
    await before.stop()

    const again = await open()
    await soon(() => expect(failed(again)).toHaveLength(1))
    expect(again.chat.room(roomId)?.unsent).not.toBeNull()
    await again.chat.outbox.drop(again.find('hike.bin')!)
    await soon(() => expect(got('look at this')).toBe(1))

    // The engine numbers the messages of a room and of a thread each from the start, so one can be taken for another.
    await again.chat.threads.in(roomId, root).attachments.send(roomId, {file: fileOf('map.bin', 1000), threadId: root})
    await soon(() => expect(failed(again)).toEqual([['map.bin', root, 'It’s larger than the server takes']]))
    for (const body of ['the first behind it', 'the second behind it']) await again.say(body)
    await soon(() => expect(again.chat.outbox.isHeldUp(roomId)).toBe(true))
    await again.chat.outbox.drop(again.chat.outbox.failed(roomId)[0]!)
    await soon(() => expect([got('the first behind it'), got('the second behind it'), got('hike.bin'), got('map.bin')]).toEqual([1, 1, 0, 0]))
  })
})
