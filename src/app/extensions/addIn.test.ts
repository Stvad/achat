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

it('adds the chat to where one of theirs is on, once', async () => {
  await put([OTHER])
  await addIn(ROOM)
  await addIn(ROOM)
  expect([places(), runs()]).toEqual([[[[OTHER, ROOM], true]], [1, 1, 0]])
})

it('starts nothing where it’s off, neither everywhere nor in other chats, and leaves it there as it is', async () => {
  for (const [rooms, id] of [[null, 'all'], [[OTHER], 'other']] as const) {
    await put(rooms, id)
    page.own.turnOff(id)
    await settle()
    await addIn(ROOM, id)
    expect([places(), runs()]).toEqual([[[rooms, false], [[ROOM], true]], [1, 0, 0]])
    page.own.list().forEach(each => page.own.remove(each.id))
  }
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
