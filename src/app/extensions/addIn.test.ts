import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {pictureOf} from '@/chat/extensionPictures.testing'
import {createAccount} from './own.testing'

// One that the person has somewhere, only for themselves in one more chat.

const [ROOM, OTHER, THIRD] = ['!a:x', '!b:x', '!c:x']
const [FIRST, SECOND] = ['', ' // second'].map(more => `/** @name Poll */${more}`)
const ANN = {id: '@ann:x', name: 'Ann', isChanged: false, isSure: true}
let account: ReturnType<typeof createAccount>
let page: Awaited<ReturnType<ReturnType<typeof account.createDevice>['open']>>
const settle = () => account.settle()
const put = async (rooms: readonly string[] | null, id = 'mine', source = FIRST) => {
  await page.own.put({name: 'Poll', source, rooms, from: ANN}, id)
  await settle()
}
const addIn = async (roomId: string, id = 'mine') => {
  const one = page.own.whole().find(each => each.id === id)!
  await page.own.addIn(roomId, one, FIRST)
  await settle()
}
const runs = () => [ROOM, OTHER, THIRD].map(roomId => page.runs(roomId).length)
const places = () => page.own.placesOf('poll').map(({rooms, carried, isOn}) => [carried ? 'from there' : rooms, isOn])

beforeEach(async () => {
  account = createAccount()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  page = await account.createDevice().open()
})
afterEach(() => {
  account.close()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('goes on where it is, and is in the new chat once, however often they add it', async () => {
  await put([OTHER])
  await addIn(ROOM)
  await addIn(ROOM)
  expect([places(), runs()]).toEqual([[[[OTHER], true], [[ROOM], true]], [1, 1, 0]])
})

it('adds nothing where one of theirs has that code already, apart from what sending puts in', async () => {
  const sent = `${FIRST}\n// End\n`
  await put([ROOM, THIRD])
  const carried = {id: 'x', eventId: '$1', addedBy: '@bob:x'}
  account.server.inRoom.set('$1', sent)
  account.server.carried.set(OTHER, [carried])
  page.extensions.follow(OTHER, [carried])
  await page.extensions.turnOn(OTHER, carried, sent, {from: ANN})
  await settle()
  await page.own.addIn(ROOM, page.own.whole().find(each => each.id === `${OTHER} x`)!, sent)
  await settle()
  expect([places(), runs()]).toEqual([[[[ROOM, THIRD], true], ['from there', true]], [1, 1, 1]])
})

it('is one for the same chat though two devices add it while they’re apart, and an off on either ends it', async () => {
  await put([OTHER])
  const tablet = account.createDevice()
  page = await tablet.open()
  await page.own.accept(page.own.asking()!, new Set(['mine']))
  account.server.online = false
  await addIn(ROOM)
  await addIn(THIRD)
  const phone = account.createDevice()
  account.server.online = true
  page = await phone.open()
  await page.own.accept(page.own.asking()!, new Set(['mine']))
  await addIn(ROOM)
  page = await tablet.open()
  await settle()
  expect([places(), runs()]).toEqual([[[[OTHER], true], [[ROOM], true], [[THIRD], true]], [1, 1, 1]])
  page.own.leave(ROOM, 'Poll')
  await settle()
  page = await phone.open()
  await settle()
  expect(runs()).toEqual([0, 1, 1])
})

it('is a yes for all places, also where it’s there already', async () => {
  const [phone, tablet] = [account.createDevice(), account.createDevice()]
  page = await phone.open()
  await put([OTHER])
  page = await tablet.open()
  await page.own.accept(page.own.asking()!, new Set(['mine']))
  account.server.online = false
  await put([THIRD], 'late', SECOND)
  account.server.online = true
  page = await phone.open()
  await put([ROOM], 'here')
  page = await tablet.open()
  const versions = () => [ROOM, OTHER, THIRD].map(roomId => page.runs(roomId))
  expect(versions(), 'two versions').toEqual([[FIRST], [SECOND], [SECOND]])
  await addIn(ROOM, 'here')
  expect(versions()).toEqual([[FIRST], [FIRST], [FIRST]])
})

it('doesn’t take the place of one that they’ve given another name meanwhile', async () => {
  await put([OTHER])
  await addIn(ROOM)
  const added = page.own.list().find(({rooms}) => rooms?.[0] === ROOM)!
  await page.own.put({name: 'Vote', source: FIRST.replace('Poll', 'Vote'), rooms: [THIRD]}, added.id)
  await settle()
  await addIn(ROOM)
  expect(page.own.list().map(({name, rooms}) => [name, rooms])).toEqual([['Poll', [OTHER]], ['Vote', [THIRD]], ['Poll', [ROOM]]])
})

it('leaves one that they’ve put elsewhere meanwhile where it is', async () => {
  await put([OTHER])
  await addIn(ROOM)
  await page.own.setRooms(page.own.list().find(({rooms}) => rooms?.[0] === ROOM)!.id, [THIRD])
  await addIn(ROOM)
  expect([places(), runs()]).toEqual([[[[OTHER], true], [[THIRD], true], [[ROOM], true]], [1, 1, 1]])
})

it('leaves one that’s on everywhere, in another version, on everywhere', async () => {
  const [phone, tablet] = [account.createDevice(), account.createDevice()]
  page = await phone.open()
  await put([OTHER])
  await addIn(ROOM)
  page = await tablet.open()
  await page.own.accept(page.own.asking()!, new Set(['mine', page.own.list()[1]?.id ?? '']))
  const added = page.own.list().find(({rooms}) => rooms?.[0] === ROOM)!
  account.server.online = false
  await put(null, added.id, SECOND)
  account.server.online = true
  page = await phone.open()
  await put([OTHER])
  await put([OTHER])
  page = await tablet.open()
  await settle()
  const versions = () => [ROOM, OTHER, THIRD].map(roomId => page.runs(roomId))
  expect(versions(), 'two versions').toEqual([[SECOND], [FIRST, SECOND], [SECOND]])
  await addIn(ROOM)
  expect(versions()).toEqual([[FIRST], [FIRST], [FIRST]])
  expect(page.own.list(), 'and makes no other one').toHaveLength(2)
})

it('gets a new version with the others', async () => {
  await put([OTHER])
  await addIn(ROOM)
  await put([OTHER], 'mine', SECOND)
  expect([ROOM, OTHER].map(roomId => page.runs(roomId))).toEqual([[SECOND], [SECOND]])
  await put([OTHER], 'mine', FIRST)
  const [, added] = page.own.list()
  await page.own.agree(added.id, added.hash)
  await settle()
  expect([ROOM, OTHER].map(roomId => page.runs(roomId))).toEqual([[FIRST], [FIRST]])
})

it('leaves one chat, and goes on in the others and everywhere', async () => {
  await put([OTHER, ROOM])
  await put([ROOM], 'again')
  page.own.leave(ROOM, 'POLL')
  await settle()
  expect([places(), runs()]).toEqual([[[[OTHER], true], [[ROOM], false]], [0, 1, 0]])
  await put(null, 'all')
  page.own.leave(ROOM, 'poll')
  await settle()
  expect([places().at(-1), runs()]).toEqual([[null, true], [1, 1, 1]])
})

it.each([['everywhere', null], ['in another chat', [OTHER]]])('starts nothing %s where it’s off, and leaves it there as it is', async (_, rooms) => {
  await put(rooms)
  page.own.turnOff('mine')
  await settle()
  await addIn(ROOM)
  expect([places(), runs()]).toEqual([[[rooms, false], [[ROOM], true]], [1, 0, 0]])
})

it('turns on again what’s off only for that chat, and makes no second one', async () => {
  await put([ROOM])
  page.own.turnOff('mine')
  await addIn(ROOM)
  expect([places(), runs()]).toEqual([[[[ROOM], true]], [1, 0, 0]])
})

it('makes one of a chat theirs for this chat, with whose it is and its pictures, and leaves it there', async () => {
  const [carried, picture] = [{id: 'x', eventId: '$1', addedBy: '@bob:x'}, await pictureOf(new Uint8Array([1]))]
  account.server.inRoom.set('$1', FIRST)
  account.server.carried.set(OTHER, [carried])
  page.extensions.follow(OTHER, [carried])
  await page.extensions.turnOn(OTHER, carried, FIRST, {from: ANN, pictures: [picture]})
  await settle()
  await addIn(ROOM, `${OTHER} x`)
  expect([places(), runs()]).toEqual([[['from there', true], [[ROOM], true]], [1, 1, 0]])
  const [mine] = page.own.list()
  expect([mine.from, await page.own.pictures(mine)]).toEqual([ANN, [picture]])
})

it('adds nothing once there’s another version than the one that was on the screen', async () => {
  await put([OTHER])
  const [shown] = page.own.list()
  await put([OTHER], 'mine', SECOND)
  await expect(page.own.addIn(ROOM, shown, FIRST)).rejects.toThrow('This changed while you were looking.')
  expect(runs()).toEqual([0, 1, 0])
})

it('adds nothing once the one that was only for that chat is for another one', async () => {
  await put([OTHER])
  await put([ROOM], 'here', SECOND)
  const [one] = page.own.list()
  page.own.turnOff('here')
  const adding = page.own.addIn(ROOM, one, FIRST)
  await page.own.setRooms('here', [THIRD])
  await expect(adding).rejects.toThrow('This changed while you were looking.')
  await settle()
  expect(runs()).toEqual([0, 1, 0])
})
