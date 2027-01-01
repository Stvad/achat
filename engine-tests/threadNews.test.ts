// What's new in threads, by what the server says and what achat keeps. The list of threads on the screen is in src/features/threads/ThreadList.test.tsx.
import {expect, it} from 'vitest'
import type {Message, ThreadPage} from '../src/chat/api.ts'
import {people, soon} from './achat.ts'
import {deafen, isSend, refusal} from './network.ts'
import {eventsIn, inTens, plainText, receiptsIn, sendInThread} from './shared.ts'

/** As many as the engine asks for at a time. */
const A_PAGE = 50
const FURTHER = 10
const THREADS = A_PAGE + FURTHER
const MORE_THAN_THE_ROOM_LOADS = 60

it('finds what each thread with something new is about, however many there are and however far back, also after the server refused', async () => {
  const {alice, bob, phone, open} = await people()
  const {room_id: room} = await alice.createRoom({name: 'Busy', invite: [bob.getUserId()!]})
  await bob.joinRoom(room)
  const write = async (body: string) => (await (await plainText(bob, room, body)).json() as {event_id: string}).event_id
  const roots: string[] = []
  await inTens(THREADS, async i => { roots[i] = await write(`topic ${i}.`) })
  await inTens(MORE_THAN_THE_ROOM_LOADS, i => write(`filler ${i}.`))
  /** Or the room would load all of it, to find where the new messages begin. */
  const readAll = async (lastWords: string) => {
    await alice.http.authedRequest('POST' as never, `/rooms/${encodeURIComponent(room)}/receipt/m.read/${encodeURIComponent(await write(lastWords))}`, undefined, {thread_id: 'main'})
  }
  await readAll('so far.')
  const {chat, untilItHas, unlock} = await open()
  await Promise.all([untilItHas(room), unlock()])
  const answer = (i: number) => sendInThread(bob, room, roots[i]!, `answer ${i}.`)
  // A sync that skips some would never tell of them.
  await inTens(FURTHER, answer)
  await soon(() => expect([chat.threads.news(room).length, chat.room(room)!.unread]).toEqual([FURTHER, FURTHER]))
  await inTens(A_PAGE, i => answer(FURTHER + i))
  await soon(() => expect(chat.threads.news(room).map(({threadId}) => threadId).toSorted()).toEqual(roots.toSorted()))

  await inTens(40, i => write(`more filler ${i}.`)) // more than a sync brings
  await readAll('the end.')
  await soon(() => expect(chat.messages(room).at(-1)?.body).toBe('the end.'))
  expect(chat.messages(room).filter(({body}) => body.startsWith('topic')), 'or the room knows them anyway').toEqual([])

  phone.network.between = async (request, send) => (/\/threads\?.*from=/.test(request.url) ? refusal(500, 'M_UNKNOWN') : send(request))
  const about = (threads: readonly Message[]) => threads.map(({body}) => body)
  const first = await chat.threads.list(room)
  expect(about(first.threads)).toHaveLength(A_PAGE)
  // The screen has the others by when that was, until it knows what they're about.
  const listed = new Set(first.threads.map(({eventId}) => eventId))
  const others = chat.threads.news(room).filter(({threadId}) => !listed.has(threadId))
  expect(others).toHaveLength(FURTHER)
  expect(Math.max(...others.map(({at}) => at))).toBeLessThanOrEqual(Math.min(...first.threads.map(({thread}) => thread!.lastAt)))
  await expect(first.more!()).rejects.toThrow()
  phone.network.between = null
  const all = [...first.threads]
  for (let page: ThreadPage | null = first; page?.more;) {
    page = await page.more()
    all.push(...page.threads)
  }
  expect(about(all).toSorted()).toEqual(roots.map((_, i) => `topic ${i}.`).toSorted())
  expect(all.map(({thread}) => thread?.unread), 'each has its own').toEqual(roots.map(() => 1))
  await chat.threads.markAllRead(room)
  await soon(() => expect([chat.threads.news(room), chat.threads.unread(room)], 'also where the room has nothing of a thread').toEqual([[], 0]))
})

// Somebody reads a thread and then writes in its room, before the next sync. For her own message, which her screen then marks as read, the engine tells
// the server of the last one of somebody else, which is the thread's last one. When both come together for one message, the server passes on only what
// was read in the room (MSC4102). So achat has to remember by itself that the thread was read.
it('keeps a thread read when the server passes on only that the room was, and counts only what comes later', async () => {
  const {alice, bob, phone, open} = await people()
  const {room_id: room} = await alice.createRoom({name: 'Workshop', invite: [bob.getUserId()!]})
  await bob.joinRoom(room)
  let achat = await open()
  await Promise.all([achat.untilItHas(room), achat.unlock()])
  const thread = () => achat.chat.threads.in(room, root)
  const words = () => thread().messages(room).map(({body}) => body)
  const unread = () => achat.chat.threads.unread(room, root)
  const {event_id: root} = await (await plainText(alice, room, 'how does it work?')).json() as {event_id: string}
  achat.chat.messages(room)
  await sendInThread(bob, room, root, 'like this')
  const {event_id: last} = await sendInThread(bob, room, root, 'and here is the long story')
  // Not only counted: the server's list of threads can tell of one that the room doesn't have yet.
  await soon(() => expect(achat.chat.messages(room).find(({eventId}) => eventId === root)?.thread).toMatchObject({replies: 2, unread: 2}))

  const read: string[] = []
  const hearAgain = deafen(phone, async (request, send) => {
    const body = await request.clone().text()
    const got = await send(request)
    if (/\/(receipt|read_markers)/.test(request.url)) read.push(decodeURIComponent(`${request.url} ${body}`))
    return got
  })
  await soon(() => expect(words()).toEqual(['how does it work?', 'like this', 'and here is the long story']))
  await thread().reading.markRead(room, thread().messages(room).at(-1))
  expect(read.some(what => what.includes(last) && what.includes(root)), 'told of the thread').toBe(true)
  read.length = 0
  await achat.chat.sendText(room, {body: 'next question'})
  await soon(() => expect(achat.chat.messages(room).at(-1)).toMatchObject({body: 'next question', status: 'sent'}))
  await achat.chat.reading.markRead(room)
  await soon(() => expect(read.some(what => what.includes(last) && !what.includes(root)), `told of the room, up to the same message: ${read}`).toBe(true))
  await soon(async () => expect((await receiptsIn(alice, room))[last]?.['m.read']?.[alice.getUserId()!], 'the server passes on only that').toEqual({ts: expect.any(Number)}))
  achat.cutOff()
  hearAgain()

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
  await soon(() => expect([unread(), words().at(-1)]).toEqual([1, 'and another']))
  expect(await thread().reading.firstUnread(room)).toBe(another)
})

/** Their encrypted room with a thread in it, all of it read. */
const quiet = async () => {
  const all = await people()
  const {alice, bob, newRoom, open} = all
  const {id: room, say} = await newRoom('Workshop')
  let achat = await open()
  await Promise.all([achat.untilItHas(room), achat.untilBobKnowsIt(), achat.unlock()])
  const listed = () => achat.chat.room(room)!
  const about = (root: string) => achat.chat.messages(room).find(({eventId}) => eventId === root)
  /** As when all of it was on the screen, up to its last message. */
  const readRoom = async (last: string) => {
    await soon(() => expect(achat.chat.messages(room).at(-1)?.eventId).toBe(last))
    await achat.chat.reading.markRead(room, achat.chat.messages(room).at(-1))
    await soon(() => expect(listed().unreadInRoom).toBe(0))
  }
  const readThread = async (root: string, last: string) => {
    const thread = achat.chat.threads.in(room, root)
    await soon(() => expect(thread.messages(room).at(-1)?.eventId).toBe(last))
    await soon(() => expect(thread.history.isBehind(room)).toBe(false))
    await thread.reading.markRead(room, thread.messages(room).at(-1))
    await soon(async () => expect((await receiptsIn(alice, room))[last]?.['m.read']?.[alice.getUserId()!]?.thread_id).toBe(root))
  }
  const root = await say('who brings what?')
  await readRoom(root)
  return {
    ...all, room, say, root, listed, about, readRoom, readThread,
    achat: () => achat,
    again: async () => {
      achat = await open()
      await achat.untilItHas(room)
    },
    answer: async (body: string, to = root) => (await sendInThread(bob, room, to, body)).event_id,
    /** What a program says while it works. */
    inPassing: async (body: string) => (await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.notice', body, 'm.relates_to': {rel_type: 'm.thread', event_id: root}} as never)).event_id,
    /** How much is new in the list, in all of the room's threads, and in each. */
    news: () => [listed().unread, achat.chat.threads.unread(room), Object.fromEntries(achat.chat.threads.news(room).map(({threadId}) => [threadId, achat.chat.threads.unread(room, threadId)]))],
  }
}

it('counts a reply in the list and in its thread until that thread is read, here or elsewhere, and not when the room is', async () => {
  const {room, say, root, listed, about, news, answer, readRoom, readThread, alice, achat} = await quiet()
  const salad = await answer('I bring the salad')
  await soon(() => expect(news()).toEqual([1, 1, {[root]: 1}]))
  await soon(() => expect(about(root)!.thread).toMatchObject({unread: 1}))
  await readThread(root, salad)
  await soon(() => expect(news()).toEqual([0, 0, {}]))

  const other = await say('when do we meet?')
  await readRoom(other)
  const dressing = await answer('and the dressing')
  await answer('at noon', other)
  await soon(() => expect(news()).toEqual([2, 2, {[root]: 1, [other]: 1}]))
  await readThread(root, dressing)
  await soon(() => expect(news()).toEqual([1, 1, {[other]: 1}]))
  const besides = await say('who else is coming?')
  await soon(() => expect(listed()).toMatchObject({unread: 2, unreadInRoom: 1, newOnlyInThreads: 0}))
  await readRoom(besides)
  await soon(() => expect(listed()).toMatchObject({unread: 1, unreadInRoom: 0, newOnlyInThreads: 1}))
  await achat().chat.threads.markAllRead(room)
  await soon(() => expect(news()).toEqual([0, 0, {}]))

  const elsewhere = await answer('read on the other device')
  await soon(() => expect(news()).toEqual([1, 1, {[root]: 1}]))
  await alice.http.authedRequest('POST' as never, `/rooms/${encodeURIComponent(room)}/receipt/m.read/${encodeURIComponent(elsewhere)}`, undefined, {thread_id: root})
  await soon(() => expect(news()).toEqual([0, 0, {}]))
})

it('has what a program says in passing there, but neither as new nor in the list, and it doesn’t hide a reply that came before much of it', async () => {
  const {bob, phone, room, say, root, achat, listed, about, news, answer, inPassing, readRoom, readThread} = await quiet()
  const said = await say('what was said last')
  await soon(() => expect(listed().preview).toContain('what was said last'))
  await readRoom(said)
  const before = listed().lastActivity
  await inPassing('looking for a bowl')
  await soon(() => expect(about(root)!.thread).toMatchObject({replies: 1, unread: 0, last: {words: 'looking for a bowl'}}))
  const slip = await say('a slip')
  await soon(() => expect(listed().preview).toContain('a slip'))
  await inPassing('looking around')
  await soon(() => expect(about(root)!.thread!.last!.words).toBe('looking around'))
  await bob.redactEvent(room, slip)
  await soon(() => expect(listed()).toMatchObject({unread: 0, preview: expect.stringContaining('what was said last'), lastActivity: before}))
  await answer('I bring a bowl')
  const spoons = await inPassing('looking for spoons')
  await soon(() => expect(about(root)!.thread).toMatchObject({replies: 4, unread: 1, mayBeFewer: false}))
  await readThread(root, spoons)
  await soon(() => expect(news()).toEqual([0, 0, {}]))

  // More than one answer of the server holds, after which the engine counts only the newest ones.
  phone.network.setOnline(false)
  const away = await answer('said while you were away')
  await inTens(60, i => inPassing(`step ${i}`))
  const last = await inPassing('the last step')
  phone.network.setOnline(true)
  await soon(() => expect([listed().newOnlyInThreads > 0 || listed().preview.includes('said while you were away'), listed().preview.includes('step')]).toEqual([true, false]))
  await soon(() => expect(about(root)!.thread).toMatchObject({unread: 1, mayBeFewer: false}))
  // The newest come first. Until the others are here, the screen doesn't go by what it hears either, and asks again (src/app/opening.ts).
  const thread = achat().chat.threads.in(room, root)
  await soon(() => expect(thread.history.isBehind(room)).toBe(false))
  expect(await thread.reading.firstUnread(room), 'where it opens').toBe(away)
  await readThread(root, last)
  await soon(() => expect(news()).toEqual([0, 0, {}]))
})

it('tells the server what was read also when achat was closed before that had heard of it', async () => {
  const {alice, room, root, phone, achat, again, news, answer} = await quiet()
  const untold = await answer('read just before closing')
  await soon(() => expect(news()).toEqual([1, 1, {[root]: 1}]))
  const asked = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    if (!/\/receipt\//.test(request.url)) return send(request)
    if (decodeURIComponent(request.url).includes(untold)) asked.resolve()
    return new Promise(() => {}) // it never gets to the server
  }
  achat().chat.threads.markAllRead(room).catch(() => {})
  await soon(() => asked.promise)
  expect(await receiptsIn(alice, room)).not.toHaveProperty([untold])
  achat().cutOff()
  phone.network.between = null
  await again()
  await soon(async () => expect((await receiptsIn(alice, room))[untold]?.['m.read']?.[alice.getUserId()!]?.thread_id).toBe(root))
  await soon(() => expect([achat().chat.threads.settled(), news()]).toEqual([true, [0, 0, {}]]))
})

it('says in the room that something in a thread wasn’t sent, that a reply could be forged, and keeps the thread when what it’s about is deleted', async () => {
  const {bob, room, root, phone, achat, about, answer} = await quiet()
  await answer('I bring the salad')
  const {chat} = achat()
  const thread = chat.threads.in(room, root)
  const words = () => thread.messages(room).map(({body, kind}) => (kind === 'deleted' ? kind : body))
  await soon(() => expect(words()).toEqual(['who brings what?', 'I bring the salad']))
  let isForbidden = true
  phone.network.between = async (request, send) => (isForbidden && isSend(request) ? refusal(403, 'M_FORBIDDEN') : send(request))
  await thread.sendText(room, {body: 'I bring nothing'})
  const failed = () => thread.messages(room).find(({body}) => body === 'I bring nothing')
  await soon(() => expect([failed()?.status, chat.threads.failed(room), about(root)!.thread!.failed]).toEqual(['failed', true, true]))
  isForbidden = false
  await chat.outbox.retry(failed()!)
  await soon(() => expect(eventsIn(bob, room).find(event => event.getContent().body === 'I bring nothing')?.getWireContent()['m.relates_to']).toMatchObject({rel_type: 'm.thread', event_id: root}))
  await soon(() => expect([failed()?.status, chat.threads.failed(room), about(root)!.thread!.failed]).toEqual(['sent', false, false]))

  await fetch(`${bob.baseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/send/m.room.message/forged`, {method: 'PUT', headers: {Authorization: `Bearer ${bob.getAccessToken()}`},
    body: JSON.stringify({msgtype: 'm.text', body: 'believe me', 'm.relates_to': {rel_type: 'm.thread', event_id: root}})})
  await soon(() => expect(about(root)!.thread!.last).toMatchObject({words: 'believe me', trustIssue: {text: 'Not encrypted', level: 'warning'}}))

  await bob.redactEvent(room, root)
  await soon(() => expect(about(root)).toMatchObject({kind: 'deleted', thread: {replies: 3}}))
  await soon(() => expect(words()).toEqual(['deleted', 'I bring the salad', 'I bring nothing', 'believe me']))
})
