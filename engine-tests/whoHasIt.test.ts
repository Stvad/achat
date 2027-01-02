// Who has a conversation's extension on, and in which version: each person's achat tells the others by itself, encrypted, in place of what it told before. When it tells is in
// src/app/extensions/telling.test.ts, and what the page shows in src/features/extensions/whoHas.test.tsx.
import {expect, it} from 'vitest'
import {deviceOf, pause, people, soon, type Started} from './achat.ts'
import {extend, linking} from './extending.ts'

/** So long it waits after each that it sends (`src/chat/values.ts`). */
const BETWEEN_MS = 5000
const cake = (version: string) => linking('cake', `https://cake.example/${version}`)

it('tells everybody who has which version, once from all devices, also of one that was on before, and makes nothing read or unread', async () => {
  const {alice, bob, friend, friendsRecoveryKey, homeserver, newRoom, open, another} = await people()
  const {id: garden, say} = await newRoom('Garden club')
  const junes = await open()
  const robins = await deviceOf(friend).open()
  await Promise.all([junes.unlock(), robins.unlockWith(friendsRecoveryKey)])
  await junes.untilBobKnowsIt()
  const [june, robin] = [extend(junes), extend(robins)]
  const [her, him] = [alice.getUserId()!, bob.getUserId()!]
  const known = ({chat}: Pick<Started, 'chat'>) => {
    const all = chat.whoHas.in(garden)
    return all && Object.fromEntries([...all].map(([id, on]) => [id, Object.fromEntries(on)]))
  }
  const bothKnow = (what: object) => soon(() => {
    for (const {skip} of [junes, robins]) skip(BETWEEN_MS)
    expect([junes, robins].map(known)).toEqual([what, what])
  })
  const sentBy = async (who: string) => {
    const {chunk} = await (await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(garden)}/messages?dir=b&limit=100`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json() as {chunk: {type: string; sender: string; content: {'m.relates_to'?: {rel_type?: string}}}[]}
    return chunk.filter(({sender, content}) => sender === who && content['m.relates_to']?.rel_type === 'm.replace').map(({type}) => type)
  }
  await june.enter(garden)
  await robin.enter(garden)
  await bothKnow({})

  const first = await junes.chat.roomExtensions.put(garden, cake('1'))
  await june.turnOn(garden)
  await bothKnow({[her]: {[first.id]: first.eventId}})
  await robin.untilIn(garden, 'new')
  await robins.chat.reading.markRead(garden) // her message that shared it
  await robin.turnOn(garden)
  await bothKnow({[her]: {[first.id]: first.eventId}, [him]: {[first.id]: first.eventId}})

  const second = await junes.chat.roomExtensions.put(garden, cake('2'), first.id)
  await june.extensions.turnOn(garden, second, cake('2').source, {version: second.version, isNext: true})
  await bothKnow({[her]: {[first.id]: second.eventId}, [him]: {[first.id]: first.eventId}})
  expect(await sentBy(her), 'nothing that the server can read').toEqual(['m.room.encrypted', 'm.room.encrypted'])

  // To the others, whatever somebody sends looks as if they had read all before it. So it waits for that.
  await say('something new')
  await soon(() => expect(junes.chat.room(garden)!.unread).toBe(1))
  june.extensions.turnOff(garden, second)
  await pause(500)
  expect(known(robins), 'not yet').toEqual({[her]: {[first.id]: second.eventId}, [him]: {[first.id]: first.eventId}})
  expect(robins.chat.messages(garden).at(-1)!.seenBy).toEqual([])
  await junes.chat.reading.markRead(garden)
  await bothKnow({[her]: {}, [him]: {[first.id]: first.eventId}})
  await june.extensions.turnOn(garden, second, cake('2').source, {version: second.version})
  await bothKnow({[her]: {[first.id]: second.eventId}, [him]: {[first.id]: first.eventId}})

  // Another device of hers, which has it on by her account's list, says nothing once more. Nor does this one after a restart.
  const tablet = await another().open()
  await tablet.unlock()
  const hers = extend(tablet)
  await hers.enter(garden)
  const asked = await soon(() => {
    const list = hers.own.asking()
    if (!list) throw new Error('Nothing to agree to yet')
    return list
  })
  await hers.own.accept(asked, new Set(asked.items.map(({id}) => id)))
  await soon(() => expect(known(tablet)).toEqual({[her]: {[first.id]: second.eventId}, [him]: {[first.id]: first.eventId}}))
  await hers.untilIn(garden, 'on')
  await june.close()
  const again = await open()
  const june2 = extend(again)
  await june2.enter(garden)
  await soon(() => expect(known(again)).toEqual(known(tablet)))
  await pause(500)
  expect(await sentBy(her)).toHaveLength(4)

  // From there she turns it off.
  hers.extensions.turnOff(garden, hers.only(garden))
  await soon(() => expect([robins, again, tablet].map(known)).toEqual(Array(3).fill({[her]: {}, [him]: {[first.id]: first.eventId}})))
  expect(await sentBy(her)).toHaveLength(5)
})
