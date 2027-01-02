// A conversation's extension gets a new version. Whoever has it on is asked, or, if they chose that for this person, has it at once and is told. When achat isn't sure enough
// for that is in src/app/extensions/taking.test.ts, and what's shown in src/features/extensions/extensions.test.tsx.
import {createHash} from 'node:crypto'
import {expect, it} from 'vitest'
import {versionBefore} from '../shared/extension.ts'
import {deviceOf, people, soon, untilItKnows} from './achat.ts'
import {extend, linking} from './extending.ts'
import {verify} from './shared.ts'

const HREF = 'https://cake.example/'
const cake = (version: string) => linking('cake', HREF + version)

it('asks the other one and leaves him his until he takes it, comes without asking once he chose that, and asks again once he wants that', async () => {
  const {alice, bob, friend, friendsRecoveryKey, newRoom, open} = await people()
  const {id: garden} = await newRoom('Garden club')
  await Promise.all([verify(bob, alice), verify(alice, bob)])
  const junes = await open()
  await junes.untilItHears()
  const robins = await deviceOf(friend).open()
  await Promise.all([junes.unlock(), robins.unlockWith(friendsRecoveryKey)])
  const [june, robin] = [extend(junes), extend(robins)]
  await june.enter(garden)
  await robin.enter(garden)
  await untilItKnows(junes, robins)
  const links = () => [june, robin].map(each => each.linksIn(garden, 'cake'))

  const first = await junes.chat.roomExtensions.put(garden, cake('1'))
  await june.turnOn(garden)
  await robin.untilIn(garden, 'new')
  const {source, writer, trustIssue} = await robin.turnOn(garden)
  expect({source, writer, trustIssue}).toEqual({source: cake('1').source, writer: {id: alice.getUserId(), mine: false}, trustIssue: null})
  expect(links()).toEqual([[`${HREF}1`], [`${HREF}1`]])

  /** As the page about it does for whoever writes a new version. */
  const update = async (version: string) => {
    const added = await junes.chat.roomExtensions.put(garden, cake(version), first.id)
    await june.extensions.turnOn(garden, added, cake(version).source, {version: added.version, isNext: true})
    return added
  }
  await update('2')
  await june.untilIn(garden, 'on') // she isn't asked
  await robin.untilIn(garden, 'changed') // nothing is shown of it until the server has said so, too
  await soon(() => expect(links()).toEqual([[`${HREF}2`], [`${HREF}1`]]))
  // That it comes right after his is what lets him take it in one step, with only what changed.
  expect(await robin.own.ofRooms.agreedBefore(garden, robin.only(garden))).toMatchObject({source: cake('1').source, isLast: true})
  expect((await robins.chat.roomExtensions.load(garden, robin.only(garden))).after).toBe(first.version)
  const {version} = await robin.turnOn(garden)

  const {taking} = robin.own.ofRooms
  await soon(async () => expect((await robins.chat.identities.look(alice.getUserId()!)).trust).toBe('verified'))
  // What runs can hear of a version a moment after the chat shows it, and refuses what's said about that one until then.
  await soon(() => taking.allow(garden, robin.only(garden), {source: cake('2').source, version, people: [alice.getUserId()!]}))
  await update('3')
  await soon(() => expect(links()).toEqual([[`${HREF}3`], [`${HREF}3`]]))
  const news = taking.news()
  expect(news).toEqual([expect.objectContaining({roomId: garden, isOn: true, isUntold: true, came: [expect.objectContaining({by: alice.getUserId()})]})])
  taking.told(garden, robin.only(garden), news[0].came)
  expect(taking.news()).toEqual([])

  taking.stop(garden, robin.only(garden))
  await update('4')
  await robin.untilIn(garden, 'changed')
  await soon(() => expect(links()).toEqual([[`${HREF}4`], [`${HREF}3`]]))
  await soon(() => robin.own.ofRooms.keep(garden, robin.only(garden)))
  expect([robin.stateIn(garden), links()[1]]).toEqual(['kept', [`${HREF}3`]])
  expect(robin.ran).not.toContain(cake('4').source)

  // The list of versions goes back from the last one to the first.
  const {roomExtensions} = robins.chat
  const now = robin.only(garden)
  const look = (eventId: string) => roomExtensions.look(garden, {...now, eventId})
  const walked = [await look(now.eventId)]
  for (let before; (before = await versionBefore(look, walked.at(-1)!)); ) walked.push(before)
  expect(walked.map(({hash, isFirst = false}) => [hash, isFirst])).toEqual(['4', '3', '2', '1'].map(n => [createHash('sha256').update(cake(n).source).digest('hex'), n === '1']))
  const times = walked.map(({sentAt}) => sentAt!)
  expect(times).toEqual(times.map(Number).sort((a, b) => b - a))
  const messages = robins.chat.messages(garden).filter(({kind}) => kind === 'm.notice')
  expect(await Promise.all(messages.map(roomExtensions.putBy))).toEqual([first.id, first.id, first.id, first.id])
})
