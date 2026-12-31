// Deleting messages, also what others wrote: only for who may, and saying so if the server won't. What's asked before is in src/features/askFirst.test.ts.
import {expect, it} from 'vitest'
import type {Message} from '../src/chat/api.ts'
import {soon} from './achat.ts'
import {encryption} from './shared.ts'
import {refusal, together} from './together.ts'

const isDeletion = ({url}: Request) => url.includes('/redact/')
/** Alice made this room, so she may. */
const asAdmin = async () => {
  const all = await together()
  const {start, bob, roomId} = all
  const achat = await start()
  const refused: string[] = []
  achat.chat.changes.onDeleteRefused(({body}) => refused.push(body))
  /** Bob writes something, and it's there with what she may do about it. */
  const his = async (body: string): Promise<Message> => {
    await bob.sendTextMessage(roomId, body)
    return soon(() => {
      const message = achat.find(body)
      if (!message || !achat.chat.changes.canDelete(message)) throw new Error(message ? 'She may not delete it' : 'It isn’t there')
      return message
    })
  }
  const isGoneForBob = ({eventId}: Message) => bob.getRoom(roomId)!.findEventById(eventId!)!.isRedacted()
  return {...all, ...achat, refused, his, isGoneForBob}
}

it('deletes what somebody else wrote, and brings it back and says so if the server refuses', async () => {
  const {chat, find, refuse, refused, his, isGoneForBob, phone, say, got} = await asAdmin()
  const rude = await his('something rude')
  for (const status of [403, 400]) {
    const answer = Promise.withResolvers<void>()
    phone.network.between = async (request, send) => {
      if (!isDeletion(request)) return send(request)
      await answer.promise
      return refusal(status, 'M_UNKNOWN')
    }
    await chat.changes.delete(rude)
    await soon(() => expect(find('something rude')).toBeUndefined())
    answer.resolve()
    await soon(() => expect(refused.splice(0)).toEqual(['something rude']))
    await soon(() => expect(find('something rude')).toBeDefined())
  }
  refuse(isDeletion, 0)
  await say('still here') // the refused one holds up nothing
  await soon(() => expect(got('still here')).toBe(1))
  await chat.changes.delete(rude)
  await soon(() => expect(isGoneForBob(rude)).toBe(true))
  expect([find('something rude'), refused]).toEqual([undefined, []])
})

it('says nothing of a refusal if whoever wrote it has deleted it meanwhile', async () => {
  const {chat, find, refused, his, phone, bob, roomId, say, got} = await asAdmin()
  const taken = await his('never mind')
  phone.network.between = async (request, send) => {
    if (!isDeletion(request)) return send(request)
    phone.network.between = null
    await bob.redactEvent(roomId, taken.eventId!)
    await bob.sendTextMessage(roomId, 'I took it back')
    await soon(() => expect(find('I took it back')).toBeDefined())
    return refusal(403, 'M_FORBIDDEN')
  }
  await chat.changes.delete(taken)
  await soon(() => expect(find('I took it back')).toBeDefined())
  await say('all right')
  await soon(() => expect(got('all right')).toBe(1))
  expect([refused, find('never mind')]).toEqual([[], undefined])
})

it('deletes it without a connection as soon as there’s one', async () => {
  const {chat, find, his, isGoneForBob, phone} = await asAdmin()
  const other = await his('something else')
  phone.network.setOnline(false)
  await chat.changes.delete(other)
  await soon(() => expect(find('something else')).toBeUndefined())
  expect(isGoneForBob(other)).toBe(false)
  phone.network.setOnline(true)
  await soon(() => expect(isGoneForBob(other)).toBe(true))
})

it('deletes with a message what it was changed to', async () => {
  const {chat, find, say, sent, alice, bob, roomId, events} = await asAdmin()
  await say('at 7')
  await chat.changes.edit(await sent('at 7'), {body: 'at 8'})
  const edit = await soon(() => {
    const id = events().find(event => event.getSender() === alice.getUserId() && event.getRelation()?.rel_type === 'm.replace')?.getId()
    if (!id) throw new Error('Bob doesn’t have the edit')
    return id
  })
  await soon(() => expect(find('at 8')?.isChanging).toBe(false))
  await chat.changes.delete(find('at 8')!)
  await soon(() => expect(find('at 8')).toBeUndefined())
  await soon(async () => expect((await bob.fetchRoomEvent(roomId, edit)).content).toEqual({}))
})

it('offers it as long as the room lets you, and only then', async () => {
  const {chat, find, untilItHas, alice, bob} = await asAdmin()
  const me = alice.getUserId()!
  const {room_id: garden} = await bob.createRoom({name: 'Garden', invite: [me], initial_state: [encryption]})
  await alice.joinRoom(garden)
  await untilItHas(garden)
  chat.messages(garden)
  await bob.sendTextMessage(garden, 'who waters the tomatoes?')
  await soon(() => expect(find('who waters the tomatoes?', garden)).toBeDefined())
  const isOffered = () => chat.changes.canDelete(find('who waters the tomatoes?', garden)!)
  expect(isOffered(), 'not for everybody').toBe(false)
  for (const [level, may] of [[50, true], [0, false]] as const) {
    await bob.setPowerLevel(garden, me, level)
    await soon(() => expect(isOffered()).toBe(may))
  }
})
