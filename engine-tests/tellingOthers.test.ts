// What others are told of: how far somebody has read, and that they're typing. What the screen makes of it is in src/chat/reading.test.ts.
import {expect, it} from 'vitest'
import {soon} from './achat.ts'
import {receiptsIn, sendInThread} from './shared.ts'
import {together} from './together.ts'

/** What goes to the server that it passes on to others: a receipt that isn't a private one, or that somebody is typing. */
const tellsOthers = async (request: Request) => {
  if (!['POST', 'PUT'].includes(request.method)) return null
  const url = decodeURIComponent(request.url)
  if (/\/typing\//.test(url)) return (await request.clone().json() as {typing: boolean}).typing ? 'typing' : null
  if (/\/receipt\/m\.read\//.test(url)) return 'receipt'
  return /\/read_markers$/.test(url) && 'm.read' in (await request.clone().json() as object) ? 'receipt' : null
}

it('tells the others how far she has read and that she’s typing, and once that’s turned off nobody, in threads neither, also after a restart', async () => {
  const {start, alice, bob, roomId, phone} = await together()
  const her = alice.getUserId()!
  const told: string[] = []
  phone.network.between = async (request, send) => {
    const what = await tellsOthers(request)
    if (what) told.push(what)
    return send(request)
  }
  const say = async (body: string) => (await bob.sendTextMessage(roomId, body)).event_id
  const receipt = async (eventId: string, kind: 'm.read' | 'm.read.private') => (await receiptsIn(kind === 'm.read' ? bob : alice, roomId))[eventId]?.[kind]?.[her]

  const before = await start()
  const first = await say('did you see this?')
  await before.chat.reading.markRead(roomId, await before.sent('did you see this?'))
  await soon(async () => expect(await receipt(first, 'm.read')).toBeDefined())
  await before.chat.reading.setTyping(roomId, true)
  await soon(() => expect(bob.getRoom(roomId)!.getMember(her)!.typing).toBe(true))
  await before.chat.reading.setTyping(roomId, false)
  expect(told).toEqual(['receipt', 'typing'])

  expect(await before.chat.reading.share({reading: false, typing: false})).toBe(true)
  await before.stop()
  told.length = 0
  const {chat, sent} = await start()
  expect(chat.reading.sharing()).toEqual({reading: false, typing: false})
  const reply = (await sendInThread(bob, roomId, first, 'in there')).event_id
  const thread = chat.threads.in(roomId, first)
  await soon(() => expect(thread.messages(roomId).map(({body}) => body)).toContain('in there'))
  await thread.reading.markRead(roomId, thread.messages(roomId).find(({body}) => body === 'in there')!)
  await thread.reading.setTyping(roomId, true)
  const read: string[] = []
  // Whatever was told of the first has reached the server before the second is there.
  for (const body of ['still there?', 'hello?']) {
    read.push(await say(body))
    await chat.reading.setTyping(roomId, true)
    await chat.reading.markRead(roomId, await sent(body))
    await soon(async () => expect(await receipt(read.at(-1)!, 'm.read.private'), 'her own devices know').toBeDefined())
  }
  await soon(async () => expect(await receipt(reply, 'm.read.private')).toBeDefined())
  expect(told).toEqual([])
  expect(await Promise.all([...read, reply].map(eventId => receipt(eventId, 'm.read')))).toEqual([undefined, undefined, undefined])
  expect(bob.getRoom(roomId)!.getMember(her)!.typing).toBe(false)
})
