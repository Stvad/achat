// Large files, which come after their message (docs/decisions/0030-the-message-first.md): what friends get, and that it gets there whatever comes between. What the
// browser delivers without achat is in scripts/browser/message-first.scenario.mjs, and the words for all of it in src/features/media/uploadBar.test.ts.
import {expect, it} from 'vitest'
import {soon} from './achat.ts'
import {asksForAddress, bytes, fileOf, isDelivery, sendingFiles} from './sendingFiles.ts'
import {PASSWORD, post, uploadEncrypted} from './shared.ts'
import {isSend, refusal} from './together.ts'

it('brings the message of a large file and what’s written after it at once, and the file after them', async () => {
  const {open, got, hold, fetched, arrives, contents, roomId} = await sendingFiles()
  const {engine, way, say} = await open()
  const letGo = hold(isDelivery)
  // As `attachments.send` does it, with a picture, which only a browser can take of a film.
  const thumbnail = {file: new Blob(['a picture'], {type: 'image/jpeg'}), width: 32, height: 24}
  await engine.sendAttachment({
    room_id: roomId, filename: 'film.webm', mime: 'video/webm', caption: null, formatted_caption: null, thread_root: null, mentions: [], mentions_room: false, spoiler: false,
    info: {width: 320, height: 240, duration_ms: 1000, blurhash: null, voice: false, waveform: null, animated: null, audio_metadata: null, gif: false},
  }, fileOf('film.webm', 3e6), thumbnail, true)
  await say('look at that')
  await soon(() => expect([got('film.webm'), got('look at that')]).toEqual([1, 1]))
  expect(contents().find(({body}) => body === 'film.webm')?.info).toMatchObject({thumbnail_file: {url: expect.any(String)}})
  await soon(() => expect(way('film.webm')).toMatchObject({isIn: false}))
  expect(await fetched('film.webm')).toBeNull()
  letGo()
  await arrives('film.webm', 3e6)
  await soon(() => expect(way('film.webm')?.isIn).toBe(true))
})

it('delivers at the next start one that achat ended over', async () => {
  const {open, got, hold, fetched, arrives} = await sendingFiles()
  const before = await open()
  const letGo = hold(isDelivery)
  await before.sendFile('hike.bin', 3.1e6)
  await soon(() => expect([got('hike.bin'), letGo.count()]).toEqual([1, 1]))
  before.cutOff()
  const {way} = await open()
  await soon(() => expect(letGo.count()).toBe(2))
  expect(await fetched('hike.bin')).toBeNull()
  letGo()
  await arrives('hike.bin', 3.1e6)
  await soon(() => expect(way('hike.bin')?.isIn).toBe(true))
})

it('names one that the server refuses, also after a restart, and sends it anew in place of the first', async () => {
  const {open, refuse, events, arrives, phone, roomId} = await sendingFiles()
  const before = await open()
  refuse(isDelivery, Infinity)
  await before.sendFile('lost.bin', 3.2e6)
  const place = {roomId, name: 'lost.bin', eventId: expect.any(String)}
  await soon(() => expect(before.chat.uploads.lost(roomId)).toMatchObject([{status: 403, place}]))
  const first = before.find('lost.bin')!.eventId!
  phone.network.between = null
  await before.stop()

  const {chat, sent} = await open()
  await soon(() => expect(chat.uploads.lost()).toMatchObject([{status: 403, place: {...place, eventId: first}}]))
  await chat.uploads.sendAgain(chat.uploads.lost()[0]!)
  expect(chat.uploads.lost()).toEqual([])
  await soon(() => expect(events().find(event => event.getId() === first)?.isRedacted()).toBe(true))
  await arrives('lost.bin', 3.2e6)
  expect((await sent('lost.bin')).eventId).not.toBe(first)
})

it('ends the delivery when the message is deleted', async () => {
  const {open, got, phone} = await sendingFiles()
  const {chat, sendFile, sent, way, stops} = await open()
  const ended = Promise.withResolvers<void>()
  let begun = 0
  phone.network.between = async (request, send) => {
    if (!isDelivery(request)) return send(request)
    begun++
    request.signal.addEventListener('abort', () => ended.resolve())
    return new Promise(() => {})
  }
  await sendFile('regret.bin', 3.4e6)
  const message = await sent('regret.bin')
  await soon(() => expect([begun, way('regret.bin')?.isIn]).toEqual([1, false]))
  await chat.changes.delete(message)
  await ended.promise
  await stops('regret.bin')
  await soon(() => expect(got('regret.bin')).toBe(0))
  expect([begun, chat.uploads.of(message)]).toEqual([1, null])
})

it('says of a friend’s file that it’s still on its way, and opens it once it’s there', async () => {
  const {open, bob, phone, roomId} = await sendingFiles()
  const {chat, find} = await open()
  const asBob = {authorization: `Bearer ${bob.getAccessToken()}`}
  const here = await uploadEncrypted(bob, bytes(5000))
  const locked = await (await fetch(bob.mxcUrlToHttp(here.url, undefined, undefined, undefined, false, true, true)!, {headers: asBob})).arrayBuffer()
  const {content_uri: url} = await (await post(`${bob.baseUrl}/_matrix/media/v1/create`, bob.getAccessToken()!)).json() as {content_uri: string}
  await bob.sendEvent(roomId, 'm.room.message' as never, {msgtype: 'm.file', body: 'his.bin', file: {...here, url}, info: {size: 5000}} as never)
  await soon(() => expect(find('his.bin')).toBeDefined())
  // The server itself would wait for 20 seconds before it says so, and Cloudflare, which stands before matrix.org, puts a page of its own in place of that, which a browser
  // hides from achat as if the connection had failed.
  phone.network.between = async (request, send) => {
    if (!request.url.includes('/download/')) return send(request)
    const at = new URL(request.url)
    if (!at.searchParams.has('timeout_ms')) at.searchParams.set('timeout_ms', '100')
    const answer = await send(new Request(at, request))
    if (answer.status === 504) throw new TypeError('Failed to fetch')
    return answer
  }
  const notYet = Promise.withResolvers<void>()
  const opened = chat.media(find('his.bin')!, notYet.resolve)
  await notYet.promise
  const put = await fetch(url.replace('mxc://', `${bob.baseUrl}/_matrix/media/v3/upload/`), {method: 'PUT', body: locked, headers: {...asBob, 'content-type': 'application/octet-stream'}})
  expect(put.status).toBe(200)
  expect(Buffer.compare(new Uint8Array(await (await opened).arrayBuffer()), bytes(5000))).toBe(0)
})

it('keeps the order in which things were written, whether the server gives an address or not', async () => {
  const {open, names, phone} = await sendingFiles()
  const {sendFile, say} = await open()
  let addresses = 0
  phone.network.between = async (request, send) => (asksForAddress(request) && ++addresses > 2 ? refusal(429, 'M_LIMIT_EXCEEDED') : send(request))
  const written = ['1.bin', 'one', '2.bin', '3.bin', 'two', '4.bin', 'three']
  for (const [i, what] of written.entries()) await (what.endsWith('.bin') ? sendFile(what, 2e6 + i * 1000) : say(what))
  await soon(() => expect(names().filter(name => written.includes(name))).toEqual(written))
  expect(addresses, 'one of them was refused an address').toBeGreaterThan(2)
})

it('sends the file first where somebody from another server is, such as a bridge', async () => {
  const {open, fetched, got, homeserver, phone, bob, roomId} = await sendingFiles()
  const registered = await post(`${homeserver}/_matrix/client/v3/register`, null, {username: `bridge-${process.pid}-${Date.now()}`, password: PASSWORD, auth: {type: 'm.login.dummy'}})
  const {access_token: token, user_id: bridge} = await registered.json() as {access_token: string; user_id: string}
  await bob.invite(roomId, bridge)
  await post(`${homeserver}/_matrix/client/v3/join/${encodeURIComponent(roomId)}`, token)
  // It has no part in this except that it's there, so only achat has to take it for one from elsewhere.
  const elsewhere = '@bridge:elsewhere.example'
  const early: string[] = []
  phone.network.between = async (request, send) => {
    if (asksForAddress(request) || isDelivery(request)) early.push(request.url)
    if (!isSend(request) && !/\/(sync|members|keys\/query|keys\/claim|sendToDevice)/.test(request.url)) return send(request)
    const asked = request.method === 'GET' ? new Request(request.url.replaceAll(encodeURIComponent(elsewhere), encodeURIComponent(bridge)), request)
      : new Request(request.url, {method: request.method, headers: request.headers, signal: request.signal, body: (await request.text()).replaceAll(elsewhere, bridge)})
    const answer = await send(asked)
    return new Response((await answer.text()).replaceAll(bridge, elsewhere), {status: answer.status, headers: {'content-type': 'application/json'}})
  }
  const {chat, sendFile} = await open()
  await soon(async () => expect((await chat.people.inRoom(roomId)).map(({id}) => id)).toContain(elsewhere))
  await sendFile('whole.bin', 3.5e6)
  await soon(() => expect(got('whole.bin')).toBe(1))
  expect(Buffer.compare((await fetched('whole.bin'))!, bytes(3.5e6)), 'at once').toBe(0)
  expect(early).toEqual([])
})
