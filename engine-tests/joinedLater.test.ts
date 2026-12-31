// A thread that began before somebody joined, in a room that shows its history only from then on. The server says nothing about such a thread: neither what it's
// about nor its replies. Those that arrive by themselves show. The words for it are in src/app/Timeline.test.tsx.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {encryption, receiptsIn, sendInThread, until} from './shared.ts'

it('says that a thread began before she came, shows what arrives in it, and has it count as read', async () => {
  const {alice, bob, open} = await people()
  const {room_id: room} = await bob.createRoom({name: 'Allotment', initial_state: [encryption, {type: 'm.room.history_visibility', state_key: '', content: {history_visibility: 'joined'}}]})
  const {event_id: root} = await bob.sendTextMessage(room, 'who has a spade?')
  await sendInThread(bob, room, root, 'I had one')
  await bob.invite(room, alice.getUserId()!)
  await alice.joinRoom(room)
  await until('Bob to see Alice', () => bob.getRoom(room)?.getJoinedMemberCount() === 2)

  const {chat, untilItHas, untilBobKnowsIt} = await open()
  await untilItHas(room)
  await untilBobKnowsIt()
  await sendInThread(bob, room, root, 'try the shed')
  const {event_id: last} = await sendInThread(bob, room, root, 'or the neighbours')
  await soon(() => expect(chat.room(room)).toMatchObject({unread: 2, unreadInRoom: 0}))

  const thread = chat.threads.in(room, root)
  const said = () => thread.messages(room).map(({body}) => body)
  await soon(() => expect([said(), thread.history.isCutOff(room), thread.history.hasOlder(room)]).toEqual([['try the shed', 'or the neighbours'], true, false]))
  await thread.reading.markRead(room, thread.messages(room).at(-1))
  await soon(async () => expect((await receiptsIn(bob, room))[last]?.['m.read']?.[alice.getUserId()!]?.thread_id).toBe(root))
  await soon(() => expect(chat.room(room)!.unread).toBe(0))
})
