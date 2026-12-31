// What a real server says about addresses with a mistake in them. What achat shows then is in src/features/startChat.test.tsx and PersonSearch.test.tsx.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

/** The only other server that the test server looks for (scripts/homeserver.mjs), and there's none. It tries for some seconds. */
const NOWHERE = '@name:nowhere.invalid'
const SILENT = 'nowhere.invalid doesn’t answer'

const start = async () => {
  const {bob, roomId, open} = await people()
  const achat = await open()
  await achat.untilItHas(roomId)
  return {...achat, roomId, him: bob.getUserId()!, rooms: () => new Set(achat.chat.rooms().map(({id}) => id))}
}

it('knows an address that nobody has, says when a server doesn’t answer, and has only the right one among the people she knows', async () => {
  const {chat, roomId, him, rooms, untilItHas} = await start()
  const nobody = him.replace('bob', 'bbo')
  expect(await chat.people.lookUp(nobody)).toBeNull()
  await expect(chat.people.lookUp(NOWHERE)).rejects.toThrow('nowhere.invalid doesn’t say whether')
  expect(await chat.people.lookUp(him)).toMatchObject({id: him})

  await expect(chat.joining.direct(NOWHERE)).rejects.toThrow(SILENT)
  await expect(chat.joining.direct(nobody)).rejects.toThrow('Nobody has the address')
  const theirChat = await chat.joining.direct(him)
  await untilItHas(theirChat)
  // The server makes a room before it invites, and leaves it there when that fails.
  await soon(() => expect(rooms()).toEqual(new Set([roomId, theirChat])))
  await soon(async () => expect((await chat.people.known()).map(({id}) => id)).toEqual([him]))
  expect((await chat.people.met()).map(({id}) => id)).toEqual([him])
})

it('says the same of a group, and doesn’t keep its room in the list', async () => {
  const {chat, roomId, rooms} = await start()
  await expect(chat.joining.group({name: 'Film night', people: [NOWHERE], encrypted: true})).rejects.toThrow(SILENT)
  await soon(() => expect(rooms()).toEqual(new Set([roomId])))
})
