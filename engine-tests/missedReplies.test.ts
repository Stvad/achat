// Replies that came while achat was closed or offline, in a thread that was opened before. The engine hears only of those that its next sync brings,
// so achat asks for the others. Where a conversation then stands on the screen, and what counts as read, is in src/app/opening.test.tsx.
import {expect, it} from 'vitest'
import type {ChatApi} from '../src/chat/api.ts'
import {type Achat, people, soon} from './achat.ts'
import {answerTo, isBusy} from './answering.ts'
import {plainText, sendInThread} from './shared.ts'

const MORE_THAN_A_SYNC = 40
const MORE_THAN_AN_ANSWER = 130
/** That achat asks for when somebody goes back in a thread. */
const MORE_THAN_A_PAGE = 45

const many = (count: number, what: string) => Array.from({length: count}, (_, i) => `${what} ${i}.`)
const wordsIn = (chat: Pick<ChatApi, 'messages'>, room: string) => chat.messages(room).map(({body}) => body)

const start = async () => {
  const all = await people()
  const {bob, open, newRoom} = all
  const {id: room, say} = await newRoom('Workshop')
  const achat = await open()
  await Promise.all([achat.untilItHas(room), achat.untilBobKnowsIt()])
  const threadIn = ({chat}: Achat, root: string) => chat.threads.in(room, root)
  const answer = async (root: string, body: string) => (await sendInThread(bob, room, root, body)).event_id
  /** A thread that she has open and has read. */
  const begin = async (topic: string, ...answers: string[]) => {
    const root = await say(topic)
    for (const body of answers) await answer(root, body)
    const thread = threadIn(achat, root)
    await soon(() => expect([wordsIn(thread, room), thread.history.hasOlder(room), thread.history.isBehind(room)]).toEqual([[topic, ...answers], false, false]))
    await thread.reading.markRead(room, thread.messages(room).at(-1))
    await soon(() => expect(achat.chat.threads.unread(room, root)).toBe(0))
    return root
  }
  /** Not encrypted, which goes faster. */
  const elsewhere = async (what: string) => {
    const [last, ...others] = many(MORE_THAN_A_SYNC, what).toReversed()
    await Promise.all(others.map(body => plainText(bob, room, body)))
    await plainText(bob, room, last!)
  }
  /** Starts achat again, and waits until its first sync has brought the newest message. */
  const openAgain = async (newest: string) => {
    const again = await open()
    await soon(() => expect(again.chat.room(room)?.preview).toContain(newest))
    return again
  }
  return {...all, room, say, achat, threadIn, answer, begin, elsewhere, openAgain}
}

it.each([
  ['the server is busy', (request: Request) => isBusy(request, {retry_after_ms: 300})],
  ['something on the way refuses', (request: Request) => answerTo(request, 403)], // as a firewall says it, without a word about Matrix
])('has a reply that no sync brought once its thread opens, also if at first %s', async (_, refusal) => {
  const {room, phone, achat, threadIn, answer, begin, elsewhere, openAgain} = await start()
  const lunch = await begin('lunch?', 'noodles', 'or soup')
  await achat.stop()
  const missed = await answer(lunch, 'soup it is')
  await elsewhere('elsewhere')
  const again = await openAgain(`elsewhere ${MORE_THAN_A_SYNC - 1}.`)
  let [refused, isRefused] = [0, true]
  phone.network.between = async (request, send) => {
    if (!isRefused || !request.url.includes('/relations/')) return send(request)
    refused++
    return refusal(request)
  }
  const thread = threadIn(again, lunch)
  const saved = ['lunch?', 'noodles', 'or soup']
  await soon(() => expect([wordsIn(thread, room), refused > 1], 'what’s saved, while it asks again by itself').toEqual([saved, true]))
  expect(thread.history.isBehind(room)).toBe(true)
  isRefused = false
  await soon(() => expect(thread.history.isBehind(room)).toBe(false))
  expect(wordsIn(thread, room)).toEqual([...saved, 'soup it is'])
  expect(await thread.reading.firstUnread(room)).toBe(missed)
})

it('shows what’s saved and what’s new while the server takes its time, says that some may be missing, and then has all of it in its order', async () => {
  const {room, phone, achat, threadIn, answer, begin, openAgain} = await start()
  const trip = await begin('where to?', 'the lake', 'or the hills')
  await achat.stop()
  const missed = many(MORE_THAN_AN_ANSWER, 'idea')
  const ids: string[] = []
  for (const idea of missed) ids.push(await answer(trip, idea))
  const again = await openAgain(missed.at(-1)!)
  const answers = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    const got = await send(request)
    if (!/\/(sync|receipt|read_markers)/.test(request.url)) await answers.promise
    return got
  }
  const thread = threadIn(again, trip)
  await soon(() => expect(wordsIn(thread, room)).toEqual(expect.arrayContaining(['where to?', 'the lake', 'or the hills', missed.at(-1)])))
  const before = wordsIn(thread, room)
  expect(before.slice(0, 3)).toEqual(['where to?', 'the lake', 'or the hills'])
  expect(before.length, 'nothing was missing, so this tests nothing').toBeLessThan(missed.length)
  expect(thread.history.isBehind(room), 'or what’s below the gap would count as read').toBe(true)
  const missing = thread.reading.missed(room)
  answers.resolve()
  expect(await missing).toBe(true)
  await soon(() => expect(wordsIn(thread, room)).toEqual(['where to?', 'the lake', 'or the hills', ...missed]))
  expect(thread.history.isBehind(room)).toBe(false)
  expect(await thread.reading.firstUnread(room)).toBe(ids[0])
})

it('begins a thread with what it’s about when only its newest reply has come', async () => {
  const {room, say, achat, threadIn, answer, elsewhere, openAgain} = await start()
  await achat.stop()
  const news = await say('have you heard?')
  const rumours = many(MORE_THAN_A_PAGE, 'rumour')
  for (const text of rumours.slice(0, -1)) await answer(news, text)
  await elsewhere('unrelated')
  await answer(news, rumours.at(-1)!)
  const again = await openAgain(rumours.at(-1)!)
  const thread = threadIn(again, news)
  // As the screen does while its upper end is in sight.
  await soon(async () => {
    if (thread.history.hasOlder(room)) await thread.history.loadOlder(room)
    expect(thread.history.hasOlder(room)).toBe(false)
  })
  await soon(() => expect(wordsIn(thread, room)).toEqual(['have you heard?', ...rumours]))
})

it('gets what an open thread missed once there’s a connection again', async () => {
  const {room, phone, achat, threadIn, answer, begin, elsewhere} = await start()
  const gift = await begin('what does she want?', 'a book')
  achat.chat.messages(room)
  phone.network.setOnline(false)
  await answer(gift, 'or a plant')
  await elsewhere('meanwhile')
  phone.network.setOnline(true)
  await soon(() => expect(wordsIn(achat.chat, room).at(-1)).toBe(`meanwhile ${MORE_THAN_A_SYNC - 1}.`))
  expect(wordsIn(achat.chat, room), 'or the sync brought the reply, too').not.toContain('what does she want?')
  await soon(() => expect(wordsIn(threadIn(achat, gift), room)).toEqual(['what does she want?', 'a book', 'or a plant']))
})

it('has the newest messages of a room that starts over while the server refuses older ones, says that those are held up, and goes on asking', async () => {
  const {room, say, phone, achat, elsewhere} = await start()
  const {chat} = achat
  await say('read before')
  await soon(() => expect(wordsIn(chat, room)).toContain('read before'))
  await chat.reading.markRead(room)
  phone.network.setOnline(false)
  await elsewhere('meanwhile')
  let [asked, isRefused] = [0, true]
  phone.network.between = async (request, send) => {
    if (!isRefused || !request.url.includes('/messages?')) return send(request)
    asked++
    return isBusy(request)
  }
  phone.network.setOnline(true)
  await soon(() => expect(wordsIn(chat, room).at(-1)).toBe(`meanwhile ${MORE_THAN_A_SYNC - 1}.`))
  expect(wordsIn(chat, room), 'or it hasn’t started over').not.toContain('read before')
  const first = chat.reading.firstUnread(room)
  await soon(() => expect([chat.history.isHeldUp(room), asked > 2]).toEqual([true, true]))
  expect(wordsIn(chat, room).at(-1), 'the rest stays there').toBe(`meanwhile ${MORE_THAN_A_SYNC - 1}.`)
  isRefused = false
  const firstNew = await first
  const all = chat.messages(room)
  expect(all[all.findIndex(({body}) => body === 'read before') + 1]?.eventId).toBe(firstNew)
  expect(chat.history.isHeldUp(room)).toBe(false)
})
