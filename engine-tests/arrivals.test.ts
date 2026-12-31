// Which messages are told of as they come. Which extension then hears it is in src/app/arrivals.test.ts, and of what else nobody is told, and what one answers, in answers.test.ts.
import {expect, it, onTestFinished} from 'vitest'
import {type Achat, people, soon} from './achat.ts'
import {hold} from './network.ts'

/** What's told of in a conversation from now on, as to an extension of it. */
const hearIn = ({chat}: Achat, roomId: string) => {
  const heard: string[] = []
  onTestFinished(chat.arrivals.watch(({text}) => heard.push(text), id => id === roomId))
  return heard
}
const lastIn = ({chat}: Achat, roomId: string) => chat.messages(roomId).at(-1)?.body

it('tells of each new message in a conversation once, open or not, also where it’s encrypted, and of no old one', async () => {
  const {alice, bob, open, phone, newRoom} = await people()
  const {id: room, say} = await newRoom('Workshop')
  const {room_id: elsewhere} = await bob.createRoom({name: 'Elsewhere', invite: [alice.getUserId()!]})
  await alice.joinRoom(elsewhere)
  let achat = await open()
  await Promise.all([achat.untilItHas(room), achat.untilItHas(elsewhere), achat.untilBobKnowsIt(), achat.unlock()])
  // The first one's key can come too late for the engine, which then tells of it without its words.
  const early = hearIn(achat, room)
  await say('from before')
  await soon(() => expect([lastIn(achat, room), early.length]).toEqual(['from before', 1]))
  let heard = hearIn(achat, room)
  await say('one')
  await soon(() => expect(heard).toEqual(['one']))
  await bob.sendTextMessage(elsewhere, 'not here')
  await say('two')
  await soon(() => expect(heard).toEqual(['one', 'two']))

  // The engine asks the server about each. By the time that's answered, someone who is looking has read it.
  const held: string[] = []
  /** What syncs have said of who read what. */
  let receipts = ''
  const letGo = hold(phone, ({url}) => url.includes('/context/') && held.push(decodeURIComponent(url)) > 0, {rule: async (request, send) => {
    const answer = await send(request)
    if (request.url.includes('/sync?')) receipts += JSON.stringify((await answer.clone().json() as {extensions?: {receipts?: object}}).extensions?.receipts ?? '')
    return answer
  }})
  const slowly = await say('slowly')
  await soon(() => expect(lastIn(achat, room)).toBe('slowly'))
  await achat.chat.reading.markRead(room)
  await soon(() => expect(receipts).toContain(slowly))
  await soon(() => expect(held.some(url => url.includes(slowly)), `it to be asked for: ${held}`).toBe(true))
  expect(heard, 'or this says nothing').not.toContain('slowly')
  letGo()
  await soon(() => expect(heard).toEqual(['one', 'two', 'slowly']))
  await say('three')
  await soon(() => expect(heard).toContain('three'))
  expect(heard).toEqual(['one', 'two', 'slowly', 'three'])

  await achat.stop()
  achat = await open()
  heard = hearIn(achat, room)
  await achat.untilItHas(room)
  await soon(() => expect(lastIn(achat, room)).toBe('three'))
  await say('four')
  await soon(() => expect(heard).toContain('four'))
  expect(heard, 'nothing that was there before').toEqual(['four'])
})
