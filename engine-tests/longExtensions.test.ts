// Extensions that are too long for an event, whose code goes as a file: who can read that, and that nobody who has one on loses it with the file. What's refused is in
// src/chat/codeFiles.test.ts, and which device brings a lost one back in src/app/extensions/own.test.ts.
import {createHash} from 'node:crypto'
import {expect, it} from 'vitest'
import {deviceOf, people, soon, untilItKnows} from './achat.ts'
import {extend, linking} from './extending.ts'
import {isUpload, refusal} from './network.ts'
import {encryption, eventsIn, uploadEncrypted} from './shared.ts'

const HREF = 'https://cake.example/'
const long = (version: string, size = 300_000) => {
  const {name, source} = linking('cake', HREF + version)
  return {name, source: `${source}\n// ☃ ${'many words '.repeat(size / 11)}`}
}
const isDownload = ({url}: Request) => /\/media\/.*download\//.test(url)
const isGone = (request: Request) => isDownload(request) && refusal(404, 'M_NOT_FOUND')

it('has a long one of her own on each of her devices, without a connection too, and a device that has it brings it back once the server has lost it', async () => {
  const {roomId: room, phone, open, another} = await people()
  const links = (on: ReturnType<typeof extend>) => on.linksIn(room, 'bring cake')
  const sent: string[] = []
  phone.network.between = async (request, send) => {
    if (isUpload(request)) sent.push(await request.clone().text())
    return send(request)
  }
  const first = await open()
  await first.unlock()
  const hers = extend(first)
  await hers.own.put({...long('1'), rooms: null})
  await soon(() => expect(hers.own.isUntold()).toBe(false))
  expect([links(hers), sent.length, sent.filter(text => text.includes('@name'))]).toEqual([[`${HREF}1`], 1, []])

  const tablet = another()
  const opened = await tablet.open()
  await opened.unlock()
  const there = extend(opened)
  const asked = await soon(() => there.own.asking() ?? Promise.reject(new Error('Nothing is asked')))
  tablet.phone.network.between = async (request, send) => isGone(request) || send(request)
  await expect(there.own.codeAsked(asked.items[0])).rejects.toThrow('doesn’t have its code any more')
  tablet.phone.network.between = null
  expect(await there.own.codeAsked(asked.items[0])).toBe(long('1').source)
  await there.own.accept(asked, new Set([asked.items[0].id]))
  await soon(() => expect(links(there)).toEqual([`${HREF}1`]))

  await hers.close()
  phone.network.setOnline(false)
  const offline = extend(await open())
  await soon(() => expect(links(offline)).toEqual([`${HREF}1`]))
  await offline.close()
  phone.network.setOnline(true)
  const looked: string[] = []
  const between = phone.network.between!
  phone.network.between = async (request, send) => {
    if (isDownload(request)) looked.push(request.method)
    return isGone(request) || between(request, send)
  }
  extend(await open())
  await soon(() => expect(sent).toHaveLength(2))
  expect([...new Set(looked)].sort(), 'without fetching it').toEqual(['GET'])
})

it('reaches the others of an encrypted conversation as a file that the server can’t read, and stays on a new device of theirs also once the message is deleted', async () => {
  const {alice, bob, friend, open, another} = await people()
  const {room_id: room} = await bob.createRoom({name: 'Workshop', invite: [alice.getUserId()!], initial_state: [encryption]})
  await alice.joinRoom(room)
  const [achat, his] = await Promise.all([open(), deviceOf(friend).open()])
  await Promise.all([achat.unlock(), his.untilItHas(room)])
  await untilItKnows(his, achat)
  const hers = extend(achat)
  await hers.enter(room)
  const {eventId, version} = await his.chat.roomExtensions.put(room, long('1'))
  await hers.untilIn(room, 'new')
  const read = await hers.turnOn(room)
  expect([read.source, read.version, read.isAsWritten]).toEqual([long('1').source, version, true])
  expect(hers.linksIn(room, 'cake')).toEqual([`${HREF}1`])
  await soon(() => expect(hers.own.isUntold()).toBe(false))

  await bob.redactEvent(room, eventId)
  const tablet = await another().open()
  await tablet.unlock()
  const there = extend(tablet)
  const asked = await soon(() => there.own.asking() ?? Promise.reject(new Error('Nothing is asked')))
  await soon(() => expect(tablet.chat.roomExtensions.look(room, {id: asked.items[0].carried!.id, eventId, addedBy: ''})).rejects.toThrow('achat can’t read its code'))
  expect(await there.own.codeAsked(asked.items[0])).toBe(long('1').source)
  await there.own.accept(asked, new Set([asked.items[0].id]))
  await there.enter(room)
  await soon(() => expect(there.nowIn(room, 'cake')).toEqual({state: 'on', links: [`${HREF}1`]}))
})

it('goes unencrypted where the conversation isn’t encrypted, and is the same code for everybody', async () => {
  const {alice, open} = await people()
  const {room_id: room} = await alice.createRoom({name: 'Open house'})
  const achat = await open()
  await soon(() => expect(achat.chat.room(room)?.encrypted).toBe(false))
  const {source} = long('1', 2_000_000)
  await achat.chat.roomExtensions.put(room, {name: 'Links', source})
  const content = await soon(() => {
    const found = eventsIn(alice, room).map(event => event.getContent()['dev.achat.extension'] as {file: {url: string; hash: string; size: number}} | undefined).find(Boolean)
    expect(found).toBeTruthy()
    return found!
  })
  const answer = await fetch(alice.mxcUrlToHttp(content.file.url, undefined, undefined, undefined, false, true, true)!, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})
  const bytes = Buffer.from(await answer.arrayBuffer())
  expect([bytes.toString() === source, content.file.size, content.file.hash]).toEqual([true, bytes.length, createHash('sha256').update(bytes).digest('hex')])
  const hers = extend(achat)
  await hers.enter(room)
  expect((await hers.turnOn(room)).source).toBe(source)
})

it('goes to somebody as a file that only they can read, and counts only from the message that’s on the screen', async () => {
  const {alice, bob, friend, open, phone, homeserver} = await people()
  const {room_id: room} = await bob.createRoom({name: 'Workshop', invite: [alice.getUserId()!], initial_state: [encryption]})
  await alice.joinRoom(room)
  const [achat, his] = await Promise.all([open(), deviceOf(friend).open()])
  await Promise.all([achat.unlock(), his.untilItHas(room)])
  await untilItKnows(his, achat)
  achat.chat.messages(room)
  const {source} = long('1')
  await his.chat.extensionFiles.send(room, {source, words: 'An extension for achat: “Links”'})
  const shown = await soon(() => achat.chat.messages(room).find(({kind, content}) => kind === 'm.file' && content) ?? Promise.reject(new Error('It hasn’t arrived')))
  expect(await achat.chat.extensionFiles.in(shown)).toEqual({name: 'Links', size: Buffer.byteLength(source), hash: createHash('sha256').update(source).digest('hex')})
  expect(await achat.chat.extensionFiles.load(shown)).toMatchObject({source})

  // Another message, which names the first one's file too.
  const other = Buffer.from(long('2').source)
  const {file} = JSON.parse((shown.content as {source: string}).source) as {file: object}
  const {event_id: otherId} = await alice.sendEvent(room, 'm.room.message' as never, {
    msgtype: 'm.file', body: 'Links', filename: 'Links.js', info: {size: other.length, mimetype: 'text/javascript'}, file: await uploadEncrypted(alice, other), itemtypes: [{file}],
    'dev.achat.extension.file': {hash: createHash('sha256').update(other).digest('hex'), name: 'Links'},
  } as never)
  let answered = 0
  phone.network.between = async (request, send) => {
    if (!decodeURIComponent(request.url).includes(`/event/${shown.eventId}`)) return send(request)
    answered++
    const event = await (await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/event/${encodeURIComponent(otherId)}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json() as object
    return Response.json({...event, event_id: shown.eventId, sender: shown.senderId})
  }
  await expect(achat.chat.extensionFiles.load(shown)).rejects.toThrow('can’t tell any more')
  expect(answered).toBeGreaterThan(0)
})
