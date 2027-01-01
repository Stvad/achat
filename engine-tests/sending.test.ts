// What becomes of a message that the server refuses, and of what was on its way when achat ended. What the screen says of it is in src/features/unsent.test.tsx.
import {expect, it} from 'vitest'
import {arrangeRooms} from '../src/app/arrangeRooms.ts'
import type {ChatApi} from '../src/chat/api.ts'
import {soon} from './achat.ts'
import {isSend, isUpload} from './network.ts'
import {together} from './together.ts'

it('says of a refused message that it wasn’t sent, holds up no others, and sends it when asked to, also after achat was closed', async () => {
  const {start, got, refuse, roomId} = await together()
  const before = await start()
  refuse(isSend, 1)
  await before.say('refused at first')
  await soon(() => expect(before.find('refused at first')?.status).toBe('failed'))
  await before.say('sent after it')
  await before.sent('sent after it')
  await soon(() => expect(before.chat.messages(roomId).at(-1)?.body, 'it stays in sight').toBe('refused at first'))
  await before.stop()

  const {chat, find, sent} = await start()
  await soon(() => expect(chat.outbox.failed(roomId).map(({body}) => body)).toEqual(['refused at first']))
  await chat.outbox.retry(find('refused at first')!)
  await sent('refused at first')
  await soon(() => expect([got('refused at first'), got('sent after it')]).toEqual([1, 1]))
  expect(chat.outbox.failed(roomId)).toEqual([])
})

it('drops only the refused one that somebody gives up, and for good', async () => {
  const {start, got, refuse, bob, roomId} = await together()
  const before = await start()
  refuse(isSend, 2)
  for (const body of ['better not', 'nor this']) await before.say(body)
  await soon(() => expect(before.chat.outbox.failed(roomId).map(({body}) => body)).toEqual(['better not', 'nor this']))
  await before.stop()

  const again = await start()
  const inTheList = {unsent: 'failed', preview: expect.stringContaining('nor this')}
  await soon(() => expect(again.chat.room(roomId)).toMatchObject(inTheList))
  const unreadBefore = again.chat.room(roomId)!.unread
  await bob.sendTextMessage(roomId, 'are you there?')
  await soon(() => expect(again.chat.room(roomId)!.unread).toBeGreaterThan(unreadBefore))
  await soon(() => expect(again.find('are you there?')).toBeDefined())
  expect(again.chat.room(roomId), 'the list goes on saying so, whatever comes').toMatchObject(inTheList)
  await soon(() => expect(again.chat.outbox.failed(roomId)).toHaveLength(2))
  await again.chat.outbox.drop(again.find('better not')!)
  await soon(() => expect(again.chat.outbox.failed(roomId).map(({body}) => body)).toEqual(['nor this']))
  await again.stop()

  const {chat, say, sent, find} = await start()
  await soon(() => expect(chat.room(roomId), 'and after the next start').toMatchObject(inTheList))
  await say('what comes after')
  await sent('what comes after')
  await soon(() => expect(find('nor this')?.status).toBe('failed'))
  expect([find('better not'), got('better not')]).toEqual([undefined, 0])
})

it('sends at the next start what was on its way when the system ended achat: a message, a change, a reaction and a file, each once', async () => {
  const {start, got, hold, events, changedTo, bob, me, roomId} = await together()
  const before = await start()
  const {event_id: question} = await bob.sendTextMessage(roomId, 'are you coming?')
  await soon(() => expect(before.find('are you coming?')).toBeDefined())
  await before.say('my old words')
  const mine = await before.sent('my old words')

  const letGo = hold(request => isSend(request) || isUpload(request))
  await before.chat.changes.edit(mine, {body: 'my new words'})
  await before.chat.reactions.toggle(before.find('are you coming?')!, '❤️')
  await before.chat.attachments.send(roomId, {file: new File(['some notes'], 'notes.txt', {type: 'text/plain'})})
  await before.say('on its way')
  before.cutOff() // at once: from here on achat doesn't keep the words itself any more

  const {find, chat, sent} = await start()
  await soon(() => expect(['on its way', 'my new words', 'notes.txt'].map(body => find(body)?.body)).not.toContain(undefined))
  expect(find('on its way')?.status).toBe('sending')
  letGo()
  await Promise.all(['on its way', 'my new words', 'notes.txt'].map(body => sent(body)))
  await soon(() => expect([got('on its way'), got('notes.txt'), changedTo()]).toEqual([1, 1, ['my new words']]))
  await soon(() => expect(chat.messages(roomId).find(({eventId}) => eventId === question)?.reactions).toMatchObject([{key: '❤️', mine: true}]))
  await soon(() => expect(bob.getRoom(roomId)!.relations.getChildEventsForEvent(question, 'm.annotation', 'm.reaction')?.getRelations().map(event => event.getSender())).toEqual([`@${me}:localhost`]))
  expect(events().filter(event => event.getContent().msgtype === 'm.file')).toHaveLength(1)
})

it('has a message once that the server got just before achat closed, though nobody heard of that', async () => {
  const {start, got, phone, roomId} = await together()
  const before = await start()
  const answer = Promise.withResolvers<void>()
  let asked = 0
  phone.network.between = async (request, send) => {
    const answered = await send(request)
    if (!isSend(request)) return answered
    asked++
    await answer.promise
    return answered
  }
  await before.say('on my way')
  await soon(() => expect(got('on my way')).toBe(1))
  await before.sent('on my way') // it came back with a sync
  before.cutOff()

  const {chat, say, sent} = await start()
  await soon(() => expect(asked, 'the engine sends it again').toBe(2))
  const mine = () => chat.messages(roomId).filter(({body}) => body === 'on my way').map(({status}) => status)
  await soon(() => expect(mine()).toEqual(['sent']))
  answer.resolve()
  await say('see you')
  await sent('see you')
  expect([mine(), got('on my way')]).toEqual([['sent'], 1])
})

/** What the list of chats shows, from the top. */
const listed = (chat: ChatApi) => arrangeRooms(chat.rooms(), '').main.map(({name, unsent, preview, unread}) => ({name, unsent, preview, unread}))
const NOT_SENT = {name: 'Secret plans', unsent: 'failed', preview: expect.stringContaining('better not')}

/** Two chats: in one a message was refused, and in the other something newer was said. */
const refusedBelow = async () => {
  const all = await together()
  const lake = await all.newRoom('Lake')
  const achat = await all.start()
  await achat.untilItHas(lake.id)
  all.refuse(isSend, 1)
  await achat.say('better not')
  await soon(() => expect(achat.find('better not')?.status).toBe('failed'))
  await lake.say('the water is warm')
  await soon(() => expect(listed(achat.chat)).toMatchObject([{name: 'Lake', preview: 'the water is warm'}, {...NOT_SENT, unread: 1}]))
  return {...all, achat, lake}
}

it('has a chat at the top where somebody writes after a message that wasn’t sent, and goes on saying that it wasn’t', async () => {
  const {achat: {chat}, bob, roomId} = await refusedBelow()
  await bob.sendTextMessage(roomId, 'are you there?')
  await soon(() => expect(listed(chat)).toMatchObject([{...NOT_SENT, unread: 2}, {name: 'Lake'}]))
})

it('and also after a restart', async () => {
  const {achat, start, bob, roomId, lake} = await refusedBelow()
  await achat.stop()
  const {chat} = await start()
  await soon(() => expect(listed(chat)).toMatchObject([{name: 'Lake'}, NOT_SENT]))
  await bob.sendTextMessage(roomId, 'are you there?')
  await soon(() => expect(listed(chat)).toMatchObject([{...NOT_SENT, unread: 2}, {name: 'Lake'}]))
  await lake.say('and so clear')
  await soon(() => expect(listed(chat)).toMatchObject([{name: 'Lake'}, {...NOT_SENT, unread: 2}]))
})
