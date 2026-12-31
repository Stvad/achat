// What can be done with a message, as others get it. The question before deleting is in src/features/messageActions.test.tsx, the menu in src/features/menuOrder.test.ts,
// and the draft that comes back after a change in src/app/composers.test.ts.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {refusing} from './refusing.ts'

const start = async () => {
  const all = await people()
  const achat = await all.open()
  await Promise.all([achat.untilItHas(all.roomId), achat.untilBobKnowsIt()])
  const {chat} = achat
  const message = (body: string) => chat.messages(all.roomId).find(each => each.body === body)!
  const atBob = () => all.bob.getRoom(all.roomId)!.getLiveTimeline().getEvents()
  /** Until it's there, and what it's like. */
  const has = (body: string) => soon(() => {
    expect(message(body)?.status).toBe('sent')
    return message(body)
  })
  return {...all, ...achat, message, atBob, has}
}

it('edits and deletes a message for everybody, and edits only one’s own', async () => {
  const {bob, roomId, chat, atBob, has, message} = await start()
  await chat.sendText(roomId, {body: 'first thoughts'})
  const first = await has('first thoughts')
  await chat.changes.edit(first, {body: 'second thoughts'})
  await has('second thoughts')
  await soon(() => expect(atBob().find(event => event.getId() === first.eventId)?.getContent().body).toBe('second thoughts'))
  await chat.changes.delete(message('second thoughts'))
  await soon(() => expect(atBob().find(event => event.getId() === first.eventId)?.isRedacted()).toBe(true))
  await soon(() => expect(message('second thoughts')).toBeUndefined())
  await bob.sendTextMessage(roomId, 'a friend’s words')
  expect(chat.changes.canEdit(await has('a friend’s words'))).toBe(false)
})

it('goes on trying while the server says to slow down', async () => {
  const {phone, roomId, chat, atBob} = await start()
  let refused = 0
  phone.network.between = async (request, send) => (refused < 2 && request.method === 'PUT' && /\/send\//.test(request.url) && refused++ < 2
    ? refusing(request, 429, {errcode: 'M_LIMIT_EXCEEDED', error: 'Too Many Requests', retry_after_ms: 200}) : send(request))
  await chat.sendText(roomId, {body: 'a little patience'})
  await soon(() => expect(atBob().map(event => event.getContent().body)).toContain('a little patience'))
  expect([refused, chat.outbox.failed(roomId)]).toEqual([2, []])
})

it('has something for what it can’t show, and for the replies in a thread', async () => {
  const {bob, roomId, chat, has} = await start()
  const kind = 'org.matrix.msc3381.poll.start'
  const text = (words: string) => ({'org.matrix.msc1767.text': words})
  await bob.sendEvent(roomId, kind as never, {
    [kind]: {question: text('Where?'), kind: 'org.matrix.msc3381.poll.disclosed', max_selections: 1, answers: [{id: 'a', ...text('Here')}, {id: 'b', ...text('There')}]}, ...text('Where?'),
  } as never)
  await soon(() => expect(chat.messages(roomId).at(-1)).toMatchObject({kind: 'unsupported', body: 'poll'}))
  const {event_id: root} = await bob.sendTextMessage(roomId, 'the root of a thread')
  await bob.sendEvent(roomId, 'm.room.message' as never, {msgtype: 'm.text', body: 'a reply', 'm.relates_to': {rel_type: 'm.thread', event_id: root, is_falling_back: true, 'm.in_reply_to': {event_id: root}}} as never)
  await has('the root of a thread')
  await soon(() => expect(chat.messages(roomId).at(-1)).toMatchObject({body: 'the root of a thread', thread: {replies: 1, last: {words: 'a reply'}}}))
})

it('accepts an invitation, and then has what’s written there', async () => {
  const {alice, bob, chat, untilItHas} = await start()
  const {room_id: room} = await bob.createRoom({name: 'New here', invite: [alice.getUserId()!]})
  await untilItHas(room)
  await soon(() => expect(chat.room(room)?.invited).toBe(true))
  await chat.joining.join({address: room, via: []})
  await soon(() => expect(chat.room(room)?.invited).toBe(false))
  await bob.sendTextMessage(room, 'welcome')
  await soon(() => expect(chat.messages(room).map(({body}) => body)).toContain('welcome'))
})
