// Which messages are told of as they come. Which extension then hears it is in src/app/arrivals.test.ts, and what one answers in answers.test.ts.
import {expect, it, onTestFinished} from 'vitest'
import {type Achat, people, soon} from './achat.ts'
import {hold} from './network.ts'

/** What's told of in a conversation from now on, as to an extension of it. */
const hearIn = ({chat}: Achat, roomId: string) => {
  const heard: string[] = []
  onTestFinished(chat.arrivals.watch(({text}) => heard.push(text), id => id === roomId))
  return heard
}
const shown = ({chat}: Achat, roomId: string, body: string) => soon(() => {
  const message = chat.messages(roomId).find(one => one.body === body)
  expect(message, `“${body}”`).toBeDefined()
  return message!
})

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
  const letGo = hold(phone, ({url}) => url.includes('/context/'))
  const slowly = await say('slowly')
  await shown(achat, room, 'slowly')
  await achat.chat.reading.markRead(room)
  await soon(async () => expect(await achat.chat.reading.position(room)).toContain(slowly))
  await letGo.asked
  expect(heard, 'or this says nothing').not.toContain('slowly')
  letGo()
  await soon(() => expect(heard).toEqual(['one', 'two', 'slowly']))

  await achat.chat.sendText(room, {body: 'said by Alice'})
  await soon(async () => expect((await shown(achat, room, 'said by Alice')).status).toBe('sent'))
  const mine = await shown(achat, room, 'said by Alice')
  await bob.sendEvent(room, 'm.reaction' as never, {'m.relates_to': {rel_type: 'm.annotation', event_id: mine.eventId, key: '👍'}, 'dev.achat.reacts_to': alice.getUserId()} as never)
  await soon(async () => expect((await shown(achat, room, 'said by Alice')).reactions).toHaveLength(1))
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
