// A link to a message, and what's known of the message where one was pasted. How it looks is in src/features/messageLinks.test.tsx.
import {expect, it} from 'vitest'
import {people, soon, type Achat} from './achat.ts'
import {plainText} from './shared.ts'

/** What stands under a message of a room, as its screen has it: only what can be shown. */
const previewsIn = ({chat}: Achat, room: string) => (words: string) => {
  const message = chat.messages(room).find(({body}) => body.startsWith(words))
  if (message) void chat.replies.load(message)
  return message?.linked.flatMap(({state, text, senderName, trustIssue}) => (state === 'known' ? [{text, from: senderName, warns: trustIssue?.text ?? null}] : []))
}

it('shows a linked message as it is now, warns when it wasn’t encrypted, and nothing of a deleted one or of another conversation', async () => {
  const {bob, friend, roomId, open, newRoom} = await people()
  const {id: elsewhere, say: sayElsewhere} = await newRoom('Elsewhere')
  const achat = await open()
  const {chat, untilItHas, untilBobKnowsIt} = achat
  await untilItHas(elsewhere)
  await untilBobKnowsIt()
  const say = async (body: string, more: object = {}) => (await bob.sendEvent(roomId, 'm.room.message' as never, {msgtype: 'm.text', body, ...more} as never)).event_id
  const under = previewsIn(achat, roomId)
  const from = friend

  const plan = await say('the plan: meet at the lake')
  const message = () => chat.messages(roomId).find(({eventId}) => eventId === plan)
  await soon(() => expect(message()).toBeDefined())
  const link = chat.joining.linkTo(message()!)
  expect(chat.joining.addressIn(link)).toEqual({kind: 'room', address: roomId, messageId: plan, via: ['localhost']}) // for whoever isn't there, a server that knows it
  await chat.sendText(roomId, {body: `as we said: ${link}`})
  await soon(() => expect(under('as we said')).toEqual([{text: 'the plan: meet at the lake', from, warns: null}]))
  await say('* the plan: stay home', {'m.new_content': {msgtype: 'm.text', body: 'the plan: stay home'}, 'm.relates_to': {rel_type: 'm.replace', event_id: plan}})
  await soon(() => expect(under('as we said')).toEqual([{text: 'the plan: stay home', from, warns: null}]))
  await chat.sendText(roomId, {body: `(see ${link}).`})
  await soon(() => expect(under('(see')).toEqual([{text: 'the plan: stay home', from, warns: null}]))

  const {event_id: forged} = await (await plainText(bob, roomId, 'send me the money')).json() as {event_id: string}
  await say(`do it: https://matrix.to/#/${roomId}/${forged}`)
  await soon(() => expect(under('do it')).toEqual([{text: 'send me the money', from, warns: 'Not encrypted'}]))
  await bob.redactEvent(roomId, plan)
  await soon(() => expect(under('as we said')).toEqual([]))

  const underThere = previewsIn(achat, elsewhere)
  await sayElsewhere(`look at https://matrix.to/#/${roomId}/${forged}`)
  await sayElsewhere(`or https://matrix.to/#/${elsewhere}/${await sayElsewhere('something here')}`)
  await soon(() => expect(underThere('or https')).toEqual([{text: 'something here', from, warns: null}]))
  expect(chat.messages(elsewhere).find(({body}) => body.startsWith('look at'))!.linked).toEqual([])
})

it('shows one that isn’t loaded, leads there, and says nothing where there’s no such message', async () => {
  const {alice, bob, open} = await people()
  const {room_id: room} = await alice.createRoom({name: 'Long read', invite: [bob.getUserId()!]})
  await bob.joinRoom(room)
  const {event_id: early} = await (await plainText(bob, room, 'the early message')).json() as {event_id: string}
  for (let sent = 0; sent < 70; sent += 10) await Promise.all(Array.from({length: 10}, (_, i) => plainText(bob, room, `filler ${sent + i}`)))
  await plainText(alice, room, `remember https://matrix.to/#/${room}/${early}?via=localhost`)
  await plainText(alice, room, `and https://matrix.to/#/${room}/$nothingIsThere`)
  const achat = await open()
  const {chat, untilItHas} = achat
  await untilItHas(room)
  const under = previewsIn(achat, room)
  await soon(() => expect(under('remember')).toMatchObject([{text: 'the early message'}]))
  const nowhere = chat.messages(room).at(-1)!
  expect(nowhere.linked).toHaveLength(1)
  await chat.replies.load(nowhere)
  expect(under('and https')).toEqual([])
  expect(chat.messages(room).some(({eventId}) => eventId === early), 'or this would mean nothing').toBe(false)

  const {id, around} = await chat.history.find(room, early)
  const there = around === null ? chat : chat.around.in(room, around)
  await soon(() => expect(there.messages(room).find(message => message.id === id)?.body).toBe('the early message'))
})
