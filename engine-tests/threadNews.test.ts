// What's new in threads, by what the server says and what achat keeps. The list of threads on the screen is in src/features/threads/ThreadList.test.tsx.
import {expect, it} from 'vitest'
import type {Message, ThreadPage} from '../src/chat/api.ts'
import {people, soon} from './achat.ts'
import {answerTo} from './answering.ts'
import {plainText, sendInThread} from './shared.ts'

/** As many as the engine asks for at a time. */
const A_PAGE = 50
const FURTHER = 10
const THREADS = A_PAGE + FURTHER
const MORE_THAN_THE_ROOM_LOADS = 60

const inTens = async (count: number, send: (i: number) => Promise<unknown>) => {
  for (let sent = 0; sent < count; sent += 10) await Promise.all(Array.from({length: Math.min(10, count - sent)}, (_, i) => send(sent + i)))
}

it('finds what each thread with something new is about, however many there are and however far back, also after the server refused', async () => {
  const {alice, bob, phone, open} = await people()
  const {room_id: room} = await alice.createRoom({name: 'Busy', invite: [bob.getUserId()!]})
  await bob.joinRoom(room)
  const write = async (body: string) => (await (await plainText(bob, room, body)).json() as {event_id: string}).event_id
  const roots: string[] = []
  await inTens(THREADS, async i => { roots[i] = await write(`topic ${i}.`) })
  await inTens(MORE_THAN_THE_ROOM_LOADS, i => write(`filler ${i}.`))
  // Or the room would load all of it, to find where the new messages begin.
  await alice.http.authedRequest('POST' as never, `/rooms/${encodeURIComponent(room)}/receipt/m.read/${encodeURIComponent(await write('so far.'))}`, undefined, {thread_id: 'main'})
  const {chat, untilItHas} = await open()
  await untilItHas(room)
  chat.messages(room)
  const answer = (i: number) => sendInThread(bob, room, roots[i]!, `answer ${i}.`)
  // A sync that skips some would never tell of them.
  await inTens(FURTHER, answer)
  await soon(() => expect(chat.threads.news(room)).toHaveLength(FURTHER))
  await inTens(A_PAGE, i => answer(FURTHER + i))
  await soon(() => expect(chat.threads.news(room).map(({threadId}) => threadId).toSorted()).toEqual(roots.toSorted()))

  expect(chat.messages(room).filter(({body}) => body.startsWith('topic')), 'or the room knows them anyway').toEqual([])

  let isRefused = true
  phone.network.between = async (request, send) => (isRefused && /\/threads\?.*from=/.test(request.url) ? answerTo(request, 500) : send(request))
  const about = (threads: readonly Message[]) => threads.map(({body}) => body)
  const first = await chat.threads.list(room)
  expect(about(first.threads)).toHaveLength(A_PAGE)
  // The screen has the others by when that was, until it knows what they're about.
  const listed = new Set(first.threads.map(({eventId}) => eventId))
  const others = chat.threads.news(room).filter(({threadId}) => !listed.has(threadId))
  expect(others).toHaveLength(FURTHER)
  expect(Math.max(...others.map(({at}) => at))).toBeLessThanOrEqual(Math.min(...first.threads.map(({thread}) => thread!.lastAt)))
  await expect(first.more!()).rejects.toThrow()
  isRefused = false
  const all = [...first.threads]
  for (let page: ThreadPage | null = first; page?.more;) {
    page = await page.more()
    all.push(...page.threads)
  }
  expect(about(all).toSorted()).toEqual(roots.map((_, i) => `topic ${i}.`).toSorted())
  expect(all.map(({thread}) => thread?.unread), 'each has its own').toEqual(roots.map(() => 1))
})

// Somebody reads a thread and then writes in its room, before the next sync. For her own message, which her screen then marks as read, the engine tells
// the server of the last one of somebody else, which is the thread's last one. When both come together for one message, the server passes on only what
// was read in the room (MSC4102). So achat has to remember by itself that the thread was read.
it('keeps a thread read when the server passes on only that the room was, and counts only what comes later', async () => {
  const {alice, bob, phone, open} = await people()
  const {room_id: room} = await alice.createRoom({name: 'Workshop', invite: [bob.getUserId()!]})
  await bob.joinRoom(room)
  let synced = Promise.resolve()
  const read: string[] = []
  phone.network.between = async (request, send) => {
    const body = await request.clone().text()
    const got = await send(request)
    // When the answer is there, so that a sync that's under way is held, too.
    if (request.url.includes('/sync?') && !body.includes('"conn_id":"encryption"')) await synced
    if (/\/(receipt|read_markers)/.test(request.url)) read.push(decodeURIComponent(`${request.url} ${body}`))
    return got
  }
  let achat = await open()
  await achat.untilItHas(room)
  const thread = () => achat.chat.threads.in(room, root)
  const words = () => thread().messages(room).map(({body}) => body)
  const unread = () => achat.chat.threads.unread(room, root)
  const {event_id: root} = await (await plainText(alice, room, 'how does it work?')).json() as {event_id: string}
  achat.chat.messages(room)
  await sendInThread(bob, room, root, 'like this')
  const {event_id: last} = await sendInThread(bob, room, root, 'and here is the long story')
  await soon(() => expect(unread()).toBe(2))

  const letGo = Promise.withResolvers<void>()
  synced = letGo.promise
  await soon(() => expect(words()).toEqual(['how does it work?', 'like this', 'and here is the long story']))
  await thread().reading.markRead(room, thread().messages(room).at(-1))
  expect(read.some(what => what.includes(last) && what.includes(root)), 'told of the thread').toBe(true)
  read.length = 0
  await achat.chat.sendText(room, {body: 'next question'})
  await soon(() => expect(achat.chat.messages(room).at(-1)).toMatchObject({body: 'next question', status: 'sent'}))
  await achat.chat.reading.markRead(room)
  await soon(() => expect(read.some(what => what.includes(last) && !what.includes(root)), `told of the room, up to the same message: ${read}`).toBe(true))
  achat.cutOff()
  letGo.resolve()

  achat = await open()
  await achat.untilItHas(room)
  achat.chat.messages(room)
  await plainText(bob, room, 'something else')
  await soon(() => expect(achat.chat.messages(room).at(-1)?.body).toBe('something else'))
  await achat.chat.reading.markRead(room)
  await soon(() => expect([achat.chat.threads.settled(), achat.chat.room(room)!.unread]).toEqual([true, 0]))
  expect([unread(), await thread().reading.firstUnread(room)]).toEqual([0, null])

  await sendInThread(bob, room, root, 'one more thing')
  await soon(() => expect(unread()).toBe(1))
  await soon(() => expect(words().at(-1)).toBe('one more thing'))
  await thread().reading.markRead(room, thread().messages(room).at(-1))
  await soon(() => expect(unread()).toBe(0))
  const {event_id: another} = await sendInThread(bob, room, root, 'and another')
  await soon(() => expect(unread()).toBe(1))
  expect(await thread().reading.firstUnread(room)).toBe(another)
})
