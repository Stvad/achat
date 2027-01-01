// Replies that came while achat was closed or offline, in a thread that was opened before. The engine hears only of those that its next sync brings,
// so achat asks for the others. Where a conversation then stands on the screen, and what counts as read, is in src/app/opening.test.tsx. A server that says it was asked too much: busyServer.test.ts.
import {expect, it} from 'vitest'
import type {ChatApi} from '../src/chat/api.ts'
import {type Achat, people, soon} from './achat.ts'
import {hold} from './network.ts'
import {inTens, plainText, sendInThread} from './shared.ts'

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
    const write = async (body: string) => expect((await plainText(bob, room, body)).status).toBe(200)
    await inTens(others.length, i => write(others[i]!))
    await write(last!)
  }
  /** Starts achat again, and waits until its first sync has brought the newest message. */
  const openAgain = async (newest: string) => {
    const again = await open()
    await soon(() => expect(again.chat.room(room)?.preview).toContain(newest))
    return again
  }
  return {...all, room, say, achat, threadIn, answer, begin, elsewhere, openAgain}
}

it('has a reply that no sync brought once its thread opens, also if something on the way refuses at first', async () => {
  const {room, phone, achat, threadIn, answer, begin, elsewhere, openAgain} = await start()
  const lunch = await begin('lunch?', 'noodles', 'or soup')
  await achat.stop()
  const missed = await answer(lunch, 'soup it is')
  await elsewhere('elsewhere')
  const again = await openAgain(`elsewhere ${MORE_THAN_A_SYNC - 1}.`)
  let refused = 0
  phone.network.between = async (request, send) => {
    if (!request.url.includes('/relations/')) return send(request)
    refused++
    return Response.json({}, {status: 403}) // as a firewall says it, without a word about Matrix
  }
  const thread = threadIn(again, lunch)
  const saved = ['lunch?', 'noodles', 'or soup']
  // Each time it waits longer before it asks again.
  await soon(() => {
    again.skip(5000)
    expect([wordsIn(thread, room), refused > 1], 'what’s saved, while it asks again by itself').toEqual([saved, true])
  })
  expect(thread.history.isBehind(room)).toBe(true)
  phone.network.between = null
  await soon(() => {
    again.skip(10_000)
    expect([thread.history.isBehind(room), wordsIn(thread, room)]).toEqual([false, [...saved, 'soup it is']])
  })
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
  // While one is locked, the engine gives nothing of the thread before the server has said whether there's a backup (#1040).
  await soon(async () => expect(await again.engine.rpc.timeline.events({room_id: room, event_type: 'm.room.encrypted', limit: 1})).toEqual([]))
  const letGo = hold(phone, ({url}) => !/\/(sync|receipt|read_markers)/.test(url))
  const thread = threadIn(again, trip)
  await soon(() => expect(wordsIn(thread, room)).toEqual(expect.arrayContaining(['where to?', 'the lake', 'or the hills', missed.at(-1)])))
  const before = wordsIn(thread, room)
  expect(before.slice(0, 3)).toEqual(['where to?', 'the lake', 'or the hills'])
  expect(before.length, 'nothing was missing, so this tests nothing').toBeLessThan(missed.length)
  expect(thread.history.isBehind(room), 'or what’s below the gap would count as read').toBe(true)
  expect(await thread.reading.firstUnread(room), 'of those that are here').toBe(ids[missed.indexOf(before[3]!)])
  const missing = thread.reading.missed(room)
  letGo()
  expect(await soon(() => missing)).toBe(true)
  await soon(() => expect([thread.history.isBehind(room), wordsIn(thread, room)]).toEqual([false, ['where to?', 'the lake', 'or the hills', ...missed]]))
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
  expect(wordsIn(again.chat, room), 'or a sync has brought the beginning, too').not.toContain('have you heard?')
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
  const loadOlder = hold(phone, ({url}) => /\/messages(\?|$)/.test(url)) // or they can be here before this has looked
  phone.network.setOnline(true)
  await soon(() => expect(wordsIn(achat.chat, room).at(-1)).toBe(`meanwhile ${MORE_THAN_A_SYNC - 1}.`))
  expect(wordsIn(achat.chat, room), 'or the sync brought the reply, too').not.toContain('what does she want?')
  loadOlder()
  await soon(() => expect(wordsIn(threadIn(achat, gift), room)).toEqual(['what does she want?', 'a book', 'or a plant']))
})
