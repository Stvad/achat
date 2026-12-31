// What a real server says about addresses with a mistake in them. What achat shows then is in src/features/startChat.test.tsx and PersonSearch.test.tsx.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

/** The only other server that the test server looks for (scripts/homeserver.mjs), and there's none. */
const NOWHERE = '@name:nowhere.invalid'

it('knows an address that nobody has, says when a server doesn’t answer, and starts nothing with either', async () => {
  const {bob, roomId, open} = await people()
  const {chat, untilItHas} = await open()
  await untilItHas(roomId)
  const [him, nobody] = [bob.getUserId()!, bob.getUserId()!.replace('bob', 'bbo')]
  expect(nobody).not.toBe(him)
  const before = chat.rooms().map(({id}) => id)

  expect(await chat.people.lookUp(nobody)).toBeNull()
  await expect(chat.people.lookUp(NOWHERE)).rejects.toThrow(`The server nowhere.invalid doesn’t say whether ${NOWHERE} exists. Check the spelling before you try it.`)
  expect(await chat.people.lookUp(him)).toMatchObject({id: him})

  const silent = `The server nowhere.invalid doesn’t answer, so ${NOWHERE} couldn’t be invited. Check the spelling, or try again later.`
  await Promise.all([ // The server itself tries for about five seconds.
    expect(chat.joining.direct(NOWHERE)).rejects.toThrow(silent),
    expect(chat.joining.group({name: 'Film night', people: [NOWHERE], encrypted: true})).rejects.toThrow(silent),
  ])
  await expect(chat.joining.direct(nobody)).rejects.toThrow(`Nobody has the address ${nobody}. Check the spelling.`)

  const theirChat = await chat.joining.direct(him)
  await untilItHas(theirChat)
  // The server makes a room before it invites, and leaves it there when that fails.
  await soon(() => expect(chat.rooms().map(({id}) => id).toSorted()).toEqual([...new Set([...before, theirChat])].toSorted()))
  expect([...await chat.people.known(), ...await chat.people.met()].map(({id}) => id).filter(id => id !== him)).toEqual([])
})
