// A thread and its room: what's written in one goes there and nowhere else, and the room says how much there is. How both look is in src/features/threads, and which
// of them has the text box in src/app/RoomView.test.tsx.
import {expect, it} from 'vitest'
import type {ChatApi} from '../src/chat/api.ts'
import {soon} from './achat.ts'
import {fileOf, sendingFiles} from './sendingFiles.ts'
import {eventsIn, plainText, receiptsIn, sendInThread} from './shared.ts'

const LONG = 70

const start = async () => {
  const all = await sendingFiles()
  const {bob, roomId: room} = all
  const achat = await all.open()
  const threadIn = (root: string) => achat.chat.threads.in(room, root)
  const words = (chat: Pick<ChatApi, 'messages'>) => chat.messages(room).map(({body}) => body)
  return {
    ...all, room, achat, threadIn, words,
    find: (chat: Pick<ChatApi, 'messages'>, body: string) => soon(() => {
      const message = chat.messages(room).find(one => one.body === body)
      expect(message, `“${body}”`).toMatchObject({status: 'sent'})
      return message!
    }),
    /** What Bob gets, and where it says that it belongs. */
    got: (body: string) => soon(() => {
      const event = eventsIn(bob, room).find(one => one.getContent().body === body)
      expect(event, `Bob to get “${body}”`).toBeDefined()
      return {type: event!.getWireType(), relation: event!.getWireContent()['m.relates_to'], mentions: (event!.getContent()['m.mentions'] as {user_ids?: string[]} | undefined)?.user_ids}
    }),
    summary: (root: string) => achat.chat.messages(room).find(({eventId}) => eventId === root)?.thread,
  }
}

it('has what’s written in a thread there and not in the room, which says how much there is, how much is new, by whom, and what’s last', async () => {
  const {bob, room, achat, threadIn, words, find, got, summary, me} = await start()
  const {event_id: root} = await bob.sendTextMessage(room, 'where shall we eat?')
  const {event_id: first} = await sendInThread(bob, room, root, 'somewhere with noodles')
  await sendInThread(bob, room, root, 'or dumplings')
  await bob.sendTextMessage(room, 'unrelated: it rains')
  await soon(() => expect(summary(root)).toMatchObject({replies: 2, unread: 2, last: {words: 'or dumplings', mine: false}, people: [{id: bob.getUserId()}]}))
  await soon(() => expect(words(achat.chat).slice(-2)).toEqual(['where shall we eat?', 'unrelated: it rains']))
  const thread = threadIn(root)
  await soon(() => expect(words(thread)).toEqual(['where shall we eat?', 'somewhere with noodles', 'or dumplings']))
  expect(thread.messages(room).map(({replyTo, thread: inside}) => [replyTo, inside]), 'inside, all that goes without saying').toEqual([[null, null], [null, null], [null, null]])

  await thread.sendText(room, {body: 'dumplings please'})
  await find(thread, 'dumplings please')
  expect(await got('dumplings please')).toMatchObject({type: 'm.room.encrypted', relation: {rel_type: 'm.thread', event_id: root, is_falling_back: true}})
  await soon(() => expect(summary(root)).toMatchObject({replies: 3, last: {words: 'dumplings please', mine: true}, people: [{id: expect.stringContaining(me)}, {id: bob.getUserId()}]}))
  expect(words(achat.chat)).not.toContain('dumplings please')

  await thread.sendText(room, {body: 'too hot for that', replyTo: await find(thread, 'somewhere with noodles')})
  const answer = await got('too hot for that')
  expect(answer).toMatchObject({relation: {rel_type: 'm.thread', event_id: root, 'm.in_reply_to': {event_id: first}}, mentions: [bob.getUserId()]})
  expect(answer.relation!.is_falling_back).not.toBe(true)
  await soon(() => expect(thread.messages(room).find(({body}) => body === 'too hot for that')?.replyTo).toMatchObject({id: first, text: 'somewhere with noodles'}))

  await thread.changes.edit(await find(thread, 'dumplings please'), {body: 'dumplings, please!'})
  await soon(() => expect(thread.messages(room).find(({body}) => body === 'dumplings, please!')).toMatchObject({edited: true, threadId: root}))
  await thread.reactions.toggle(await find(thread, 'or dumplings'), '👍')
  await soon(() => expect(thread.messages(room).find(({body}) => body === 'or dumplings')!.reactions).toMatchObject([{key: '👍', count: 1, mine: true}]))

  await thread.attachments.send(room, {file: fileOf('menu.pdf', 3000)})
  expect((await got('menu.pdf')).relation).toMatchObject({rel_type: 'm.thread', event_id: root})
  await thread.places.send(room, {place: {latitude: 37.8199, longitude: -122.4783, accuracy: 12}})
  await soon(() => expect(eventsIn(bob, room).find(event => event.getContent().msgtype === 'm.location')?.getWireContent()['m.relates_to']).toMatchObject({rel_type: 'm.thread', event_id: root}))

  await achat.chat.sendText(room, {body: 'for the room'})
  expect((await got('for the room')).relation).toBeUndefined()
})

it('begins a thread with any message, also without a connection', async () => {
  const {bob, room, phone, threadIn, words, got, summary} = await start()
  const {event_id: root} = await bob.sendTextMessage(room, 'unrelated: it rains')
  await soon(() => expect(summary(root)).toBeNull())
  phone.network.setOnline(false)
  const thread = threadIn(root)
  await soon(() => expect(words(thread)).toEqual(['unrelated: it rains']))
  await thread.sendText(room, {body: 'take an umbrella'})
  await soon(() => expect(words(thread)).toEqual(['unrelated: it rains', 'take an umbrella']))
  phone.network.setOnline(true)
  expect((await got('take an umbrella')).relation).toMatchObject({rel_type: 'm.thread', event_id: root})
  await soon(() => expect(summary(root)).toMatchObject({replies: 1}))
})

it('loads a long thread as far back as it goes, each reply once and in order, and what’s read in it counts there', async () => {
  const {alice, bob, room, achat, threadIn, words, summary} = await start()
  const {event_id: root} = await (await plainText(bob, room, 'what a thread is about')).json() as {event_id: string}
  const details = Array.from({length: LONG}, (_, i) => `detail ${i}.`)
  for (const detail of details) await sendInThread(bob, room, root, detail)
  for (let i = 0; i < 30; i++) await plainText(bob, room, `meanwhile ${i}.`)
  await soon(() => expect(words(achat.chat)).toContain('meanwhile 29.'))
  const thread = threadIn(root)
  // As the screen does while its upper end is in sight.
  await soon(async () => {
    if (thread.history.hasOlder(room)) await thread.history.loadOlder(room)
    expect(thread.history.hasOlder(room)).toBe(false)
  })
  await soon(() => expect(words(thread)).toEqual(['what a thread is about', ...details]))
  const {event_id: news} = await sendInThread(bob, room, root, 'one more detail')
  await soon(() => expect(words(thread).at(-1)).toBe('one more detail'))
  await thread.reading.markRead(room, thread.messages(room).at(-1))
  await soon(async () => expect((await receiptsIn(alice, room))[news]?.['m.read']?.[alice.getUserId()!]?.thread_id).toBe(root))
  await achat.chat.history.loadBackTo(room, root)
  await soon(() => expect(summary(root)).toMatchObject({replies: LONG + 1, unread: 0}))
})
