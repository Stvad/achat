// What's new in one thread, from its first reply on, and what counts as that.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {isSend, refusal} from './network.ts'
import {eventsIn, inTens, receiptsIn, sendInThread} from './shared.ts'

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
  const {reading} = achat().chat.threads.in(room, root)
  expect(await reading.firstUnread(room)).toBe(elsewhere)
  await alice.http.authedRequest('POST' as never, `/rooms/${encodeURIComponent(room)}/receipt/m.read/${encodeURIComponent(elsewhere)}`, undefined, {thread_id: root})
  await soon(() => expect(news()).toEqual([0, 0, {}]))
  await soon(async () => expect(await reading.firstUnread(room), 'an open thread stays at the end then').toBeNull())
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
