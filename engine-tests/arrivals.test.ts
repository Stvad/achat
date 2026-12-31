// What extensions hear of, and what they answer by themselves. Which of them hears it, and whether it may answer, is in src/app/arrivals.test.ts.
import {expect, it} from 'vitest'
import type {Arrival, Message} from '../src/chat/api.ts'
import {type Achat, people, soon} from './achat.ts'
import {plainText, sendInThread} from './shared.ts'

/** Tells of everything that comes there, as to an extension of that conversation. */
const hearIn = ({chat}: Achat, roomId: string, hear: (arrival: Arrival) => void = () => {}) => {
  const heard: string[] = []
  chat.arrivals.watch(arrival => {
    heard.push(arrival.text)
    hear(arrival)
  }, id => id === roomId)
  return heard
}
const shown = ({chat}: Achat, roomId: string, body: string) => soon(() => {
  const message = chat.messages(roomId).find(one => one.body === body)
  expect(message, `“${body}”`).toBeDefined()
  return message!
})
/** A reaction to a message of hers, as achat sends it. */
const reactTo = async ({alice, bob}: Pick<Awaited<ReturnType<typeof people>>, 'alice' | 'bob'>, achat: Achat, message: Message, key: string) => {
  await bob.sendEvent(message.roomId, 'm.reaction' as never, {'m.relates_to': {rel_type: 'm.annotation', event_id: message.eventId, key}, 'dev.achat.reacts_to': alice.getUserId()} as never)
  await soon(() => expect(achat.chat.messages(message.roomId).find(({eventId}) => eventId === message.eventId)!.reactions.map(one => one.key)).toEqual([key]))
}

/** The engine first tries for seconds to read what's new and has no key here, and only then tells of the next. */
const readEarlier = async ({alice, roomId}: Pick<Awaited<ReturnType<typeof people>>, 'alice' | 'roomId'>) => {
  await alice.sendReadReceipt(alice.getRoom(roomId)!.getLiveTimeline().getEvents().at(-1)!)
}

it('tells of each new message in a conversation once, open or not, also where it’s encrypted, and of no old one or reaction', async () => {
  const all = await people()
  const {alice, bob, open, phone, newRoom} = all
  await readEarlier(all)
  const {id: room, say} = await newRoom('Workshop')
  const {room_id: elsewhere} = await bob.createRoom({name: 'Elsewhere', invite: [alice.getUserId()!]})
  await alice.joinRoom(elsewhere)
  let achat = await open()
  await Promise.all([achat.untilItHas(room), achat.untilItHas(elsewhere), achat.untilBobKnowsIt()])
  await achat.chat.reactionNotifications.set(true)
  const early = hearIn(achat, room)
  await say('from before')
  await soon(() => expect(early).toEqual(['from before']))
  let heard = hearIn(achat, room)
  await say('one')
  await soon(() => expect(heard).toEqual(['one']))
  await bob.sendTextMessage(elsewhere, 'not here')
  await say('two')
  await soon(() => expect(heard).toEqual(['one', 'two']))

  // The engine asks the server about each. By the time that's answered, someone who is looking has read it.
  const [asked, answer] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  phone.network.between = async (request, send) => {
    if (request.url.includes('/context/')) {
      asked.resolve()
      await answer.promise
    }
    return send(request)
  }
  const slowly = await say('slowly')
  await shown(achat, room, 'slowly')
  await achat.chat.reading.markRead(room)
  await soon(async () => expect(await achat.chat.reading.position(room)).toContain(slowly))
  await asked.promise
  expect(heard, 'or this says nothing').not.toContain('slowly')
  phone.network.between = null
  answer.resolve()
  await soon(() => expect(heard).toEqual(['one', 'two', 'slowly']))

  await achat.chat.sendText(room, {body: 'said by Alice'})
  await soon(async () => expect((await shown(achat, room, 'said by Alice')).status).toBe('sent'))
  await reactTo(all, achat, await shown(achat, room, 'said by Alice'), '👍')
  await say('three')
  await soon(() => expect(heard).toEqual(['one', 'two', 'slowly', 'three']))

  await achat.stop()
  achat = await open()
  heard = hearIn(achat, room)
  await achat.untilItHas(room)
  await shown(achat, room, 'three')
  await say('four')
  await soon(() => expect(heard).toContain('four'))
  expect(heard, 'nothing that was there before').toEqual(['four'])
})

/** Her extension answers whatever ends in a question mark. */
const answering = async () => {
  const all = await people()
  const {bob, open, newRoom} = all
  await readEarlier(all)
  const {id: room, say} = await newRoom('Workshop')
  const start = async () => {
    const achat = await open()
    await Promise.all([achat.untilItHas(room), achat.untilBobKnowsIt()])
    /** What became of it, by what it answered. */
    const outcomes: Record<string, string> = {}
    hearIn(achat, room, arrival => {
      if (!arrival.text.endsWith('?')) return
      void achat.chat.answers.send(arrival, 'at six', 'Away', () => {}).then(() => 'answered', (error: Error) => error.message).then(outcome => { outcomes[arrival.text] = outcome })
    })
    return {...achat, outcomes}
  }
  const answers = () => bob.getRoom(room)!.getLiveTimeline().getEvents().concat(bob.getRoom(room)!.getThreads().flatMap(({events}) => events))
    .filter((event, i, events) => event.getSender() === all.alice.getUserId() && event.getContent().body === 'at six' && events.findIndex(one => one.getId() === event.getId()) === i)
  return {...all, room, say, start, answers}
}

it('answers a person where they wrote, so that everyone can see who did, and never a program, an edit, a reaction, or what the server could have made up', async () => {
  const all = await answering()
  const {bob, room, say, start, answers} = all
  const achat = await start()
  const {chat, outcomes} = achat
  await chat.reactionNotifications.set(true)
  await say('when do you come?')
  await soon(() => expect(answers()).toHaveLength(1))
  expect(answers()[0]!.getContent()).toMatchObject({msgtype: 'm.notice', body: 'at six', 'dev.achat.by_extension': {name: 'Away'}})
  await soon(async () => expect((await shown(achat, room, 'at six')).status).toBe('sent'))
  const answer = await shown(achat, room, 'at six')
  expect([answer.mine, await chat.answers.sentBy(answer)]).toEqual([true, 'Away'])

  await say('am I a program?', {msgtype: 'm.notice'})
  await say('and I?', {'dev.achat.by_extension': {name: 'Bob’s'}})
  await plainText(bob, room, 'not encrypted?')
  await reactTo(all, achat, answer, 'really?')
  const root = await say('a thread')
  const {event_id: inThread} = await sendInThread(bob, room, root, 'here too?')
  await soon(() => expect(answers()).toHaveLength(2))
  expect(answers()[1]!.getWireContent()['m.relates_to']).toMatchObject({rel_type: 'm.thread', event_id: root})
  await say('* and this?', {'m.new_content': {msgtype: 'm.text', body: 'and this?'}, 'm.relates_to': {rel_type: 'm.replace', event_id: inThread}})
  await soon(() => expect(chat.threads.in(room, root).messages(room).map(({body}) => body)).toContain('and this?'))
  await say('are you still there?')
  await soon(() => expect(outcomes).toHaveProperty(['are you still there?']))
  // Of notices nobody is told, by the account's own rules. That one wouldn't be answered either is in src/chat/answers.test.ts.
  expect(outcomes).toEqual({
    'when do you come?': 'answered', 'here too?': 'answered', 'are you still there?': 'answered',
    'and I?': expect.stringContaining('by a program'), 'not encrypted?': expect.stringContaining('certain'),
  })
  await soon(() => expect(answers()).toHaveLength(3))
})

it('hasn’t read what was written before its answer, also after a restart', async () => {
  const {bob, room, say, start, answers} = await answering()
  let achat = await start()
  const unread = () => achat.chat.room(room)!.unread
  const first = await say('please call me')
  await soon(() => expect(unread()).toBe(1))
  await say('when are you back?')
  await soon(() => expect(answers()).toHaveLength(1))
  await soon(() => expect([achat.chat.room(room)!.preview, unread()]).toEqual(['You (extension): at six', 2]))
  await sendInThread(bob, room, first, 'or tomorrow?')
  await soon(() => expect(answers()).toHaveLength(2))
  await soon(() => expect(unread()).toBe(3))

  await achat.stop()
  achat = await start()
  const {chat} = achat
  expect(await chat.reading.firstUnread(room)).toBe(first)
  await soon(() => expect([unread(), chat.threads.unread(room, first)]).toEqual([3, 1]))
  // As when both were on the screen.
  const thread = chat.threads.in(room, first)
  await soon(() => expect(thread.messages(room).map(({body}) => body)).toEqual(['please call me', 'or tomorrow?', 'at six']))
  await thread.reading.markRead(room, thread.messages(room).at(-1))
  await chat.reading.markRead(room, chat.messages(room).at(-1))
  await soon(() => expect([unread(), chat.threads.unread(room, first)]).toEqual([0, 0]))
})
