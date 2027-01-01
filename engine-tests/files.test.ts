// Files that go before their message, as small ones always do: without a connection, refused, broken off, cancelled. How the bar and the lines look is in
// src/features/media/uploadBar.test.ts and src/features/unsent.test.tsx.
import {describe, expect, it} from 'vitest'
import {jpeg as fromParis} from '../src/chat/photos.testing.ts'
import {soon} from './achat.ts'
import {fileOf, sendingFiles} from './sendingFiles.ts'
import {decrypted, type EncryptedFile, eventsIn, uploadEncrypted} from './shared.ts'
import {isUpload, refusal} from './network.ts'

describe('without a connection', () => {
  it('keeps files and voice messages over a restart, and sends them once, in order, a photo without its place', async () => {
    const {start, open, contents, phone, bob, roomId} = await sendingFiles()
    const before = await open()
    phone.network.setOnline(false)
    await before.stop()

    const offline = await start()
    await offline.chat.attachments.send(roomId, {file: new File([fromParis as Uint8Array<ArrayBuffer>], 'paris.jpg', {type: 'image/jpeg'}), caption: 'from the tower'})
    await offline.say('and after it')
    await offline.chat.attachments.send(roomId, {file: new File(['hm'], 'Voice message.webm', {type: 'audio/webm'}), voice: {durationMs: 2000, waveform: [0, 1]}})
    await soon(() => expect(offline.chat.messages(roomId).slice(-3).map(({kind, status}) => [kind, status])).toEqual([['m.image', 'waiting'], ['m.text', 'sending'], ['m.audio', 'sending']]))
    await soon(() => expect(offline.chat.room(roomId)?.unsent).toBe('waits'))
    expect(offline.chat.outbox.failed(roomId)).toEqual([])
    offline.cutOff()

    const again = await start()
    await soon(() => expect(again.chat.messages(roomId).filter(({mine}) => mine)).toHaveLength(3))
    phone.network.setOnline(true)
    const said = () => contents().filter(({msgtype, body}) => msgtype && body !== 'written before achat existed').map(({msgtype}) => msgtype)
    await soon(() => expect(said()).toHaveLength(3))
    await again.say('the last one') // whatever was sent twice came before it
    await soon(() => expect(contents().at(-1)?.body).toBe('the last one'))
    expect(said()).toEqual(['m.image', 'm.text', 'm.audio', 'm.text'])
    const photo = await decrypted(bob, contents().find(({body}) => body === 'from the tower')!.file as EncryptedFile)
    expect(photo!.includes('2026:12:25 10:11:12')).toBe(true)
    expect(photo!.equals(Buffer.from(fromParis)), 'without the place').toBe(false)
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
    await soon(() => expect(before.chat.outbox.isHeldUp(roomId)).toBe(true))
    expect(got('look at this')).toBe(0)
    await before.stop()

    const again = await open()
    await soon(() => expect(failed(again)).toHaveLength(1))
    // After a restart that's all that says so in the list of rooms. It's what waits behind the refused one.
    await soon(() => expect(again.chat.room(roomId)).toMatchObject({unsent: 'failed', preview: 'You: look at this'}))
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

  it('says how much has gone out, when all of it has, and once the server has it', async () => {
    const {open, got, withoutAddresses, fetched} = await sendingFiles()
    const {chat, engine, sendFile, way} = await open()
    const [begin, answer] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    withoutAddresses(async (request, send) => {
      if (!isUpload(request)) return send(request)
      await begin.promise
      const answered = await send(request)
      await answer.promise // as behind a proxy, which has all of it long before the server
      return answered
    })
    const SIZE = 30e6
    const sent: number[] = []
    engine.onUpload(news => sent.push(news.sent))
    await sendFile('film.bin', SIZE)
    await soon(() => expect(way('film.bin')).toMatchObject({size: SIZE, sent: 0, allOutAt: null, isIn: false}))
    begin.resolve()
    await soon(() => expect(way('film.bin')).toMatchObject({sent: SIZE, allOutAt: expect.any(Number), isIn: false}))
    expect(sent.some(now => now > 0 && now < SIZE), 'also on the way').toBe(true)
    expect(sent, 'never less than before').toEqual(sent.toSorted((a, b) => a - b))
    expect(got('film.bin')).toBe(0)
    answer.resolve()
    await soon(() => expect(got('film.bin')).toBe(1))
    expect(chat.uploads.notes()).toMatchObject([{size: SIZE, tries: 1, end: 'sent', last: [{sent: SIZE, status: 200}]}])
    expect((await fetched('film.bin'))?.length).toBe(SIZE)
  })

  it('names one whose upload keeps breaking off, and giving it up lets the rest go', async () => {
    const {open, got, withoutAddresses, roomId} = await sendingFiles()
    const {chat, sendFile, say} = await open()
    withoutAddresses(async (request, send) => {
      if (isUpload(request)) throw new TypeError('Failed to fetch')
      return send(request)
    })
    await sendFile('hike.bin', 2e6)
    await say('did you get it?')
    await soon(() => expect(chat.uploads.stuck(roomId)).toMatchObject({message: {body: 'hike.bin'}, status: null, holdsUp: true}))
    expect(got('did you get it?')).toBe(0)
    await chat.outbox.drop(chat.uploads.stuck(roomId)!.message)
    await soon(() => expect(got('did you get it?')).toBe(1))
    expect([got('hike.bin'), chat.uploads.stuck(roomId)]).toEqual([0, null])
  })

  it('ends an upload that somebody cancels, which holds up nothing, and understands a proxy that finds a file too large', async () => {
    const {open, got, withoutAddresses, roomId} = await sendingFiles()
    const {chat, sendFile, say, find, way, stops} = await open()
    const never = Promise.withResolvers<void>()
    const ended = Promise.withResolvers<void>()
    withoutAddresses(async (request, send) => {
      if (!isUpload(request)) return send(request)
      request.signal.addEventListener('abort', () => ended.resolve())
      await never.promise
      return send(request)
    })
    await sendFile('regret.bin', 2e6)
    await soon(() => expect(way('regret.bin')).not.toBeNull())
    await chat.outbox.drop(find('regret.bin')!)
    await ended.promise
    await stops('regret.bin')
    withoutAddresses(async (request, send) => (isUpload(request) ? new Response('too much', {status: 413}) : send(request)))
    await say('and now?')
    await soon(() => expect(got('and now?')).toBe(1))
    await sendFile('huge.bin', 2.1e6)
    await soon(() => expect(chat.outbox.failed(roomId)).toMatchObject([{body: 'huge.bin', notSentBecause: 'It’s larger than the server takes'}]))
    expect(chat.uploads.notes()).toMatchObject([{end: 'cancelled', tries: 1}, {end: null, tries: 1, last: [{status: 413}]}])
    expect(got('regret.bin')).toBe(0)
  })
})

// The place by which a file is kept is the only thing that says where it was to go, and the whole room would see it otherwise.
it('a file that was picked in a thread belongs to that thread after a restart, and goes out there', async () => {
  const {start, bob, roomId} = await sendingFiles()
  const before = await start()
  const {event_id: root} = await bob.sendTextMessage(roomId, 'who has the map?')
  await before.sent('who has the map?')
  const {drafts} = before.chat.threads.in(roomId, root)
  expect(await drafts.files.keep('staging', roomId, drafts.files.newId(), fileOf('map.bin', 100))).toBe(true)
  await before.stop()

  const {chat} = await start()
  const thread = chat.threads.in(roomId, root)
  const [kept, ...others] = await thread.drafts.files.all('staging')
  expect([kept?.place, others]).toEqual([roomId, []])
  expect((await chat.drafts.files.all('staging')).map(({place}) => place), 'not in the room itself').not.toContain(roomId)
  await thread.attachments.send(roomId, {file: kept!.pieces[0] as File})
  await soon(() => expect(eventsIn(bob, roomId).find(event => event.getContent().body === 'map.bin')?.getWireContent()['m.relates_to']).toMatchObject({rel_type: 'm.thread', event_id: root}))
})

it('a photo that its sender hid is known to be hidden, and one that’s sent hidden is for whoever gets it', async () => {
  const HIDDEN = 'page.codeberg.everypizza.msc4193.spoiler'
  const {start, contents, bob, roomId} = await sendingFiles()
  const photo = (body: string, more: object) => uploadEncrypted(bob, fromParis).then(file => bob.sendEvent(roomId, 'm.room.message' as never, {msgtype: 'm.image', body, file, info: {w: 4, h: 3, mimetype: 'image/jpeg'}, ...more} as never))
  const {chat, sent} = await start()
  await photo('they-marry.jpg', {[HIDDEN]: true, [`${HIDDEN}.reason`]: 'the end of the film'})
  await photo('lake.jpg', {})
  const spoilerOf = async (body: string) => (await sent(body)).content.spoiler
  expect([await spoilerOf('they-marry.jpg'), await spoilerOf('lake.jpg')]).toEqual(['the end of the film', null])
  for (const [name, spoiler] of [['kiss.jpg', true], ['boat.jpg', false]] as const) await chat.attachments.send(roomId, {file: new File([fromParis as Uint8Array<ArrayBuffer>], name, {type: 'image/jpeg'}), spoiler})
  const at = (name: string) => contents().find(({body}) => body === name)
  await soon(() => expect(at('boat.jpg')).toBeDefined())
  expect([at('kiss.jpg')?.[HIDDEN], !!at('boat.jpg')?.[HIDDEN]]).toEqual([true, false])
})
