// An extension that answers by itself: only once that's allowed, marked for everyone, in the same thread, and never a program. How it asks for that, and what's shown on
// such an answer, is in src/features/extensions/answering.test.tsx.
import {expect, it, onTestFinished, vi} from 'vitest'
import {type Achat, people, soon} from './achat.ts'
import {extend} from './extending.ts'
import {eventsIn, plainText, sendInThread} from './shared.ts'

const code = (words: string) => ({name: 'Away', source: `/** @name Away */
export default ({newMessagesFacet}) => newMessagesFacet.of({id: 'away/answer', hear: ({text}, {answer}) => { if (text.endsWith('?')) answer('${words}').catch(() => {}) }})`})
const WANTED = 'It wanted to answer a message by itself, and may not do that here.'

/** Alice's achat, with the extension in "Secret plans", where Bob knows of this device. */
const away = async () => {
  const all = await people()
  const {alice, bob, roomId: room, open} = all
  const achat = await open()
  await Promise.all([achat.unlock(), achat.untilBobKnowsIt()])
  const hers = extend(achat)
  await hers.enter(room)
  const {extensions, own} = hers
  await achat.chat.roomExtensions.put(room, code('at six'))
  await hers.turnOn(room)
  const id = own.ofRooms.idOf(room, hers.only(room))
  return {
    ...all, room, achat, hers, id,
    ask: async (body: string) => (await bob.sendTextMessage(room, body)).event_id,
    allow: () => own.answers.allow(id, room, {hash: own.whole().find(each => each.id === id)!.hash, name: 'Away', isOpen: false}),
    /** What the page about it says that it did in vain. */
    problems: () => {
      const state = extensions.state(room, hers.only(room))
      return state.kind === 'on' ? state.problems : state.kind
    },
    /** As Bob's app has them. */
    answers: () => eventsIn(bob, room).filter(event => event.getSender() === alice.getUserId() && event.getContent()['dev.achat.by_extension'])
      .map(event => ({...event.getContent(), thread: (event.getWireContent()['m.relates_to'] as {event_id?: string} | undefined)?.event_id})),
  }
}
const unreadIn = ({chat}: Achat, room: string) => chat.room(room)!.unread

it('answers only once that was allowed, in the thread, and never a program, an edit, a reaction, or what the server could have made up', async () => {
  const {alice, bob, room, achat, hers, id, ask, allow, problems, answers} = await away()
  await achat.chat.reactionNotifications.keep() // as achat does by itself. Without it, the engine tells of no reaction.
  /** What extensions hear. */
  const heard: string[] = []
  onTestFinished(achat.chat.arrivals.watch(({text}) => heard.push(text)))
  /** What the engine tells of. */
  const told: (string | null)[] = []
  onTestFinished(achat.engine.onEvent(event => { if (event.type === 'notification') told.push(event.notification.event_id) }))
  /** Why something wasn't answered. */
  const refused: string[] = []
  const [NOT_ALLOWED, BY_PROGRAM, UNSURE] = ['This extension may not answer by itself in this conversation, on this device.', 'This was sent by a program, and those aren’t answered.', 'It isn’t certain who wrote this message, so it isn’t answered.']
  const warn = vi.spyOn(console, 'warn').mockImplementation((what: unknown, why: unknown) => { if (what === 'An extension’s answer wasn’t sent') refused.push((why as Error).message) })
  onTestFinished(() => warn.mockRestore())
  await ask('when do you come?')
  await soon(() => expect(problems()).toEqual([WANTED]))
  await soon(() => expect(refused).toEqual([NOT_ALLOWED]))

  allow()
  await ask('and now?')
  await soon(() => expect(answers()).toEqual([{msgtype: 'm.notice', body: 'at six', 'm.mentions': {}, 'dev.achat.by_extension': {name: 'Away'}, thread: undefined}]))
  const inList = () => achat.chat.messages(room).find(({body, eventId}) => body === 'at six' && eventId)
  await soon(() => expect(inList()).toBeDefined())
  const mine = inList()!
  expect(await achat.chat.answers.sentBy(mine)).toBe('Away')

  const me = alice.getUserId()!
  await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.notice', body: 'am I a program?'} as never)
  await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body: 'and I?', 'dev.achat.by_extension': {name: 'Bob’s'}} as never)
  await soon(() => expect(refused).toEqual([NOT_ALLOWED, BY_PROGRAM]))
  await plainText(bob, room, 'not encrypted?')
  await soon(() => expect(refused).toEqual([NOT_ALLOWED, BY_PROGRAM, UNSURE]))
  // One to her message notifies now (src/chat/reactionRule.ts), and the engine says of it what it says of messages.
  const {event_id: reaction} = await bob.sendEvent(room, 'm.reaction' as never, {'m.relates_to': {rel_type: 'm.annotation', event_id: mine.eventId, key: 'really?'}, 'dev.achat.reacts_to': me} as never)
  await soon(() => expect(told).toContain(reaction))
  const root = await ask('a thread')
  const {event_id: inThread} = await sendInThread(bob, room, root, 'here too?')
  await soon(() => expect(answers().map(({thread}) => thread)).toEqual([undefined, root]))
  await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body: '* and this?', 'm.new_content': {msgtype: 'm.text', body: 'and this?'}, 'm.relates_to': {rel_type: 'm.replace', event_id: inThread}} as never)
  await ask('last one?')
  await soon(() => expect(answers()).toHaveLength(3))
  await soon(() => expect(heard).toEqual(['when do you come?', 'and now?', 'and I?', 'not encrypted?', 'a thread', 'here too?', 'last one?']))
  expect(refused, 'nothing else was even tried').toEqual([NOT_ALLOWED, BY_PROGRAM, UNSURE])

  // New code has to be allowed again.
  await achat.chat.roomExtensions.put(room, code('never'), hers.only(room).id)
  await hers.turnOn(room)
  expect(hers.own.answers.rooms(id)).toEqual([])
  await ask('still there?')
  await soon(() => expect(problems()).toEqual([WANTED]))
  expect(answers()).toHaveLength(3)
})

it('leaves unread what was written before its answer, there and in threads, also after a restart', async () => {
  const {room, achat, hers, ask, allow, answers, bob, open} = await away()
  await achat.chat.reading.markRead(room)
  await soon(() => expect(unreadIn(achat, room)).toBe(0))
  allow()
  const first = await ask('please call me')
  await soon(() => expect(unreadIn(achat, room)).toBe(1))
  await ask('when are you back?')
  await soon(() => expect(answers()).toHaveLength(1))
  await soon(() => expect(achat.chat.room(room)).toMatchObject({unread: 2, preview: 'You (extension): at six'}))
  await sendInThread(bob, room, first, 'or tomorrow?')
  await soon(() => expect(answers()).toHaveLength(2))
  await soon(() => expect(unreadIn(achat, room)).toBe(3))
  await hers.close()

  const again = await open()
  await again.untilItHas(room)
  again.chat.messages(room)
  await soon(() => expect(unreadIn(again, room)).toBe(3))
  expect(await again.chat.reading.firstUnread(room)).toBe(first)
  expect(again.chat.threads.unread(room, first)).toBe(1)
  const thread = again.chat.threads.in(room, first)
  await soon(() => expect(thread.messages(room).map(({body}) => body)).toContain('or tomorrow?'))
  await thread.reading.markRead(room)
  await soon(() => expect(unreadIn(again, room)).toBe(2))
  await again.chat.reading.markRead(room)
  await soon(() => expect(unreadIn(again, room)).toBe(0))
})
