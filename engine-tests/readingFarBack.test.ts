// What's proven to have been read when many messages lie between, or a program wrote it. The simple cases are in reading.test.ts.
import {expect, it} from 'vitest'
import {pause, soon} from './achat.ts'
import {HISTORY, LOOKUPS, reopened} from './reopened.ts'

const JUST_NOW = 500

it('what a program said in passing and then made its answer isn’t taken for read', async () => {
  const {root, happened: answer, staysUnread} = await reopened(async ({reply, bob, room}) => {
    const answer = await reply('Looking…', {msgtype: 'm.notice'})
    await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body: '* At nine', 'm.new_content': {msgtype: 'm.text', body: 'At nine'}, 'm.relates_to': {rel_type: 'm.replace', event_id: answer}} as never)
    return answer
  }, LOOKUPS)
  await staysUnread([answer], root)
})

it('the server isn’t asked for the same again and again, however often notifications want to know', async () => {
  let asked = 0
  const {root, happened: {last}, areRead, phone} = await reopened(async ({reply, read, root, say}) => {
    const first = await reply('a small one')
    for (let i = 0; i < 40; i++) await say(`filler ${i}`)
    const last = await reply('a big one')
    await read(first, root)
    return {first, last}
  }, HISTORY)
  const {between} = phone.network
  phone.network.between = async (request, send) => {
    if (request.url.includes('/event/')) asked++
    return between!(request, send)
  }
  const all = Array.from({length: 200}, () => areRead([last], root))
  expect(new Set(await Promise.all(all))).toEqual(new Set([false]))
  expect(asked).toBeLessThan(5)
})

it('goes by when a message was sent, also where the engine can’t load it and says when it was read', async () => {
  const {root, happened: {last}, staysUnread} = await reopened(async ({reply, read, root, say}) => {
    const first = await reply('a small one')
    for (let i = 0; i < 40; i++) await say(`filler ${i}`)
    const last = await reply('a big one')
    await pause(JUST_NOW) // so that it was read later than the last one was sent
    await read(first, root)
    return {first, last}
  }, {...HISTORY, isRefused: ({first}) => first})
  await staysUnread([last], root)
})

it('what’s in the room itself is as sure, although its number is too low while the engine loads what it has missed', async () => {
  const {chat, room, happened: said, areRead, staysUnread, read, goOn} = await reopened(async ({say, reply}) => {
    const said = [await say('I do.'), await say('Or not.')]
    for (let i = 0; i < 30; i++) await reply(`filler ${i}`)
    return said
  }, HISTORY)
  // Now and then the engine still has the one from before achat was closed.
  expect(chat.room(room)!.unreadInRoom, 'this is what it’s about').toBeLessThan(said.length)
  await staysUnread(said, null)
  goOn()
  await soon(() => expect(chat.room(room)!.unreadInRoom).toBeGreaterThanOrEqual(said.length))
  expect(await areRead(said, null)).toBe(false)
  await read(said[1]!, 'main')
  await soon(async () => expect(await areRead(said, null)).toBe(true))
})
