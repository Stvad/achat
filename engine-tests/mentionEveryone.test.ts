// @room: who may use it, what it sends, and for whom it's loud. What's offered and shown is in src/features/mentions.test.ts and tellsEveryone.test.tsx.
import {expect, it, onTestFinished} from 'vitest'
import {people, soon} from './achat.ts'
import {device} from './shared.ts'

const trip = async () => {
  const all = await people()
  const {id: room} = await all.newRoom('Trip')
  const achat = await all.open()
  await achat.untilItHas(room)
  await achat.untilBobKnowsIt()
  const message = (body: string) => achat.chat.messages(room).find(one => one.body === body)
  const sent = (body: string) => soon(() => {
    expect(message(body)?.status).toBe('sent')
    return message(body)!
  })
  return {...all, ...achat, room, message, sent}
}

it('tells everyone, but nobody twice when it’s edited, and everyone when an edit adds it', async () => {
  const {bob, chat, room, sent} = await trip()
  type Content = Record<string, unknown> & {body?: string; 'm.mentions'?: object; 'm.new_content'?: {body: string; 'm.mentions'?: object}}
  const contents = () => bob.getRoom(room)!.getLiveTimeline().getEvents().flatMap(event => [event, event.replacingEvent()]).flatMap(event => (event ? [event.getContent<Content>()] : []))
  /** What goes out when she changes one to that: whom it tells, and what the message then says. */
  const change = async (from: string, to: string) => {
    await chat.changes.edit(await sent(from), {body: to})
    const edit = await soon(() => {
      const found = contents().find(content => content['m.new_content']?.body === to)
      expect(found).toBeDefined()
      return found!
    })
    return {tells: edit['m.mentions'] ?? {}, says: edit['m.new_content']!['m.mentions']}
  }

  await chat.sendText(room, {body: 'dinner? @room at 8'})
  await soon(() => expect(contents().find(({body}) => body === 'dinner? @room at 8')?.['m.mentions']).toEqual({room: true}))
  const again = await change('dinner? @room at 8', 'dinner? @room at 9')
  expect(again.says, 'editing keeps it').toEqual({room: true})
  expect(again.tells, 'but doesn’t tell everyone again').not.toHaveProperty('room')

  await chat.sendText(room, {body: 'bring food'})
  expect((await change('bring food', 'bring food @room')).tells).toEqual({room: true})
  expect((await change('bring food @room', 'bring drinks @room')).tells, 'they know already').not.toHaveProperty('room')
})

it('is loud only from someone who may', async () => {
  const {alice, bob, homeserver, chat, room, sent} = await trip()
  const carol = await device(homeserver, `carol-of-${alice.getUserIdLocalpart()}`, {register: true})
  onTestFinished(() => carol.stopClient())
  await alice.invite(room, carol.getUserId()!)
  await carol.joinRoom(room)
  await alice.setPowerLevel(room, bob.getUserId()!, 50)
  await soon(async () => expect(await Promise.all([undefined, bob.getUserId()!, carol.getUserId()!].map(id => chat.roomSettings.mayMentionEveryone(room, id)))).toEqual([true, true, false]))
  await soon(async () => expect((await chat.people.inRoom(room)).filter(({invited}) => !invited)).toHaveLength(3))

  // The server lets anybody send it. Only its rules say whom it tells.
  await chat.sendText(room, {body: 'now we are three'})
  await sent('now we are three')
  const everyone = {'m.mentions': {room: true}}
  await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body: 'I may: @room', ...everyone} as never)
  await carol.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body: 'I may not: @room', ...everyone} as never)
  await carol.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body: 'I still may not: @room Alice', 'm.mentions': {room: true, user_ids: [alice.getUserId()]}} as never)
  await soon(() => expect(chat.messages(room).filter(({body}) => body.includes('may')).map(({body, highlighted}) => [body, highlighted]))
    .toEqual([['I may: @room', true], ['I may not: @room', false], ['I still may not: @room Alice', true]]))
})
