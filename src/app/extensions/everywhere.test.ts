import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {RoomExtension} from '@/chat/api'
import {pictureOf} from '@/chat/extensionPictures.testing'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {textLinksFacet} from '../extensionPoints'
import {insteadIdOf} from './agree'
import {createAccount} from './own.testing'
import {createExtensions} from './running'

// A yes to one version, for all places where the person has one with its name.

const [ROOM, OTHER] = ['!a:x', '!b:x']
const [FIRST, SECOND, THIRD] = ['', ' // second', ' // third'].map(more => `/** @name Poll */${more}`)
const own = (source: string, rooms: readonly string[] | null = null) => ({name: 'Poll', source, rooms})
const inRoom = (roomId: string, n = 1): RoomExtension => ({id: 'x', eventId: `$${n} ${roomId}`, addedBy: '@bob:x'})
let account: ReturnType<typeof createAccount>
type Page = Awaited<ReturnType<ReturnType<typeof account.createDevice>['open']>>
const settle = () => account.settle()

beforeEach(() => {
  account = createAccount()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  account.close()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
/** The chat has this by now, and each version names the one before. */
const post = (roomId: string, source: string, n = 1) => {
  const now = inRoom(roomId, n)
  account.server.inRoom.set(now.eventId, source)
  if (n > 1) account.server.about.set(now.eventId, {after: `version ${inRoom(roomId, n - 1).eventId}`, afterId: inRoom(roomId, n - 1).eventId})
  account.server.carried.set(roomId, [now])
  return now
}
const enter = async (page: Page, ...rooms: string[]) => {
  for (const roomId of rooms) page.extensions.follow(roomId, account.server.carried.get(roomId) ?? [])
  await settle()
}
const yes = async (page: Page, roomId: string, source: string, n = 1) => {
  await page.extensions.turnOn(roomId, inRoom(roomId, n), source, {version: `version ${inRoom(roomId, n).eventId}`, isNext: true})
  await settle()
}
const put = async (page: Page, source: string, rooms: readonly string[] | null = null, id = 'mine') => {
  await page.own.put(own(source, rooms), id)
  await settle()
}
/** Somebody's own yes put it there. */
const sent = (roomId: string, source: string, n: number) => ({roomId, extension: post(roomId, source, n), version: `version ${inRoom(roomId, n).eventId}`})
const kind = (page: Page, roomId: string, n = 1) => page.extensions.state(roomId, inRoom(roomId, n)).kind
const follow = async (page: Page) => {
  const asked = page.own.asking()!
  await page.own.accept(asked, new Set(asked.items.map(({id}) => id)))
  await settle()
}
/** In both chats, from there. */
const inBoth = async () => {
  for (const roomId of [ROOM, OTHER]) post(roomId, FIRST)
  const device = account.createDevice()
  const page = await device.open()
  await enter(page, ROOM, OTHER)
  await yes(page, ROOM, FIRST)
  await yes(page, OTHER, FIRST)
  return {device, page}
}

it('takes the place of a chat’s one that’s another version, only where that was on, and on all devices', async () => {
  const {page} = await inBoth()
  page.extensions.turnOff(OTHER, inRoom(OTHER))
  await put(page, SECOND, ['!c:x'])
  expect([page.runs(ROOM), page.runs(OTHER), page.runs('!c:x'), kind(page, ROOM)]).toEqual([[SECOND], [], [SECOND], 'off'])
  const other = await account.createDevice().open()
  await follow(other)
  await enter(other, ROOM, OTHER)
  expect([other.runs(ROOM), other.runs(OTHER), other.runs('!c:x')]).toEqual([[SECOND], [], [SECOND]])
  expect(other.own.placesOf('poll').map(({id, rooms, isOn}) => [id, rooms, isOn])).toEqual(expect.arrayContaining([['mine', ['!c:x'], true], [insteadIdOf({roomId: ROOM, id: 'x'}), [ROOM], true], [`${ROOM} x`, [ROOM], false], [`${OTHER} x`, [OTHER], false]]))
})

it('adds nothing for a chat where one that’s everywhere works already', async () => {
  const {page} = await inBoth()
  await put(page, SECOND)
  expect([page.runs(ROOM), page.runs(OTHER), page.own.list().map(({id}) => id)]).toEqual([[SECOND], [SECOND], ['mine']])
})

it('is the chat’s own one where the chat has that version by now', async () => {
  const {page} = await inBoth()
  for (const roomId of [ROOM, OTHER]) post(roomId, SECOND, 2)
  await enter(page, ROOM, OTHER)
  await yes(page, ROOM, SECOND, 2)
  expect([page.runs(ROOM), page.runs(OTHER), kind(page, OTHER, 2), page.own.list()]).toEqual([[SECOND], [SECOND], 'on', []])
})

it('takes its place if the chat gets yet another version just then, or is getting one', async () => {
  const {page} = await inBoth()
  for (const roomId of [ROOM, OTHER]) post(roomId, SECOND, 2)
  await enter(page, ROOM, OTHER)
  const {look} = account.chat.roomExtensions
  vi.spyOn(account.chat.roomExtensions, 'look').mockImplementation(async (...asked) => {
    const about = await look(...asked)
    post(ROOM, THIRD, 3)
    page.extensions.follow(ROOM, [inRoom(ROOM, 3)])
    account.server.carried.set(OTHER, [])
    account.server.replaced.set(OTHER, ['x'])
    page.extensions.follow(OTHER, [])
    return about
  })
  await put(page, SECOND, ['!c:x'])
  expect([page.runs(ROOM), page.runs(OTHER), page.own.list().length]).toEqual([[SECOND], [SECOND], 3])
})

it('keeps what’s off at the same version, and off', async () => {
  const {page} = await inBoth()
  await put(page, FIRST)
  page.own.turnOff('mine')
  post(ROOM, SECOND, 2)
  await enter(page, ROOM)
  await yes(page, ROOM, SECOND, 2)
  const [mine] = page.own.list()
  expect([page.own.isOn(mine), await page.own.code(mine.hash), page.runs('!c:x'), page.runs(ROOM), page.runs(OTHER)]).toEqual([false, SECOND, [], [SECOND], [SECOND]])
  await page.own.turnOn(mine)
  await settle()
  expect([page.runs(ROOM), page.runs('!c:x')]).toEqual([[SECOND], [SECOND]])
})

describe('a version that they’ve sent to chats themselves', () => {
  /** The chat has it, and this page hasn't heard of that yet. */
  const offs = (page: Page) => page.own.whole().map(each => [each.id, page.own.isOn(each), each.carried?.eventId])

  it('is the chats’ own one for them, in one step, also where the chat hasn’t told of it', async () => {
    const {page} = await inBoth()
    await page.own.putInAll({name: 'Poll', source: SECOND, from: null, posted: [sent(ROOM, SECOND, 2), sent(OTHER, SECOND, 2)]})
    expect(offs(page)).toEqual([[`${ROOM} x`, true, `$2 ${ROOM}`], [`${OTHER} x`, true, `$2 ${OTHER}`]])
    await enter(page, ROOM, OTHER)
    expect([page.runs(ROOM), page.runs(OTHER), kind(page, ROOM, 2), page.own.list()]).toEqual([[SECOND], [SECOND], 'on', []])
  })

  it('takes the place of the chat’s where that didn’t get it', async () => {
    const {page} = await inBoth()
    await page.own.putInAll({name: 'Poll', source: SECOND, from: null, posted: [sent(ROOM, SECOND, 2)]})
    await enter(page, ROOM, OTHER)
    expect([page.runs(ROOM), page.runs(OTHER), page.own.list().map(({id}) => id)]).toEqual([[SECOND], [SECOND], [insteadIdOf({roomId: OTHER, id: 'x'})]])
    await page.own.putInAll({name: 'Poll', source: SECOND, from: null, posted: [sent(OTHER, SECOND, 2)]})
    await enter(page, OTHER)
    expect([page.runs(OTHER), kind(page, OTHER, 2)], 'and goes on as theirs once the chat has it, too').toEqual([[SECOND], 'off'])
  })

  it('stays off where it was off, and starts nowhere', async () => {
    const {page} = await inBoth()
    page.extensions.turnOff(OTHER, inRoom(OTHER))
    await put(page, FIRST, [ROOM])
    page.own.turnOff('mine')
    const [mine] = page.own.list()
    await page.own.put({...own(SECOND, [ROOM]), isOff: true, posted: [sent(ROOM, SECOND, 2), sent(OTHER, SECOND, 2), sent('!c:x', SECOND, 2)]}, 'mine', mine)
    await enter(page, ROOM, OTHER, '!c:x')
    expect([page.runs(ROOM), page.runs(OTHER), page.runs('!c:x')]).toEqual([[SECOND], [], []])
    expect([ROOM, OTHER, '!c:x'].map(roomId => kind(page, roomId, 2)), 'nobody is asked about what they’ve said no to').toEqual(['on', 'off', 'new'])
  })

  it('is on in a chat where their own works and they had decided nothing', async () => {
    const page = await account.createDevice().open()
    await put(page, FIRST)
    post(ROOM, FIRST)
    await enter(page, ROOM)
    await page.own.put({...own(SECOND), posted: [sent(ROOM, SECOND, 2)]}, 'mine')
    await enter(page, ROOM)
    expect([page.runs(ROOM), kind(page, ROOM, 2)]).toEqual([[SECOND], 'own'])
  })

  const update = (page: Page, posted: readonly ReturnType<typeof sent>[] = []) => page.own.putInAll({name: 'Poll', source: SECOND, from: null, posted})
  it('takes the place of the chats’ also if nobody can say what they have', async () => {
    const {device} = await inBoth()
    account.close()
    const page = await device.open()
    account.server.online = false
    page.extensions.turnOff(OTHER, inRoom(OTHER))
    await update(page)
    expect([page.runs(ROOM), page.runs(OTHER)]).toEqual([[SECOND], []])
  })

  it('isn’t theirs if they say no while achat asks what the chats have', async () => {
    const {page} = await inBoth()
    vi.spyOn(account.chat.roomExtensions, 'look').mockImplementationOnce(async () => {
      page.extensions.turnOff(ROOM, inRoom(ROOM))
      throw new Error('not there')
    })
    await expect(update(page)).rejects.toThrow('changed while you were looking')
    expect([page.runs(ROOM), page.runs(OTHER)]).toEqual([[], [FIRST]])
  })

  it('says so where there’s nothing that it could update', async () => {
    const {page} = await inBoth()
    for (const roomId of [ROOM, OTHER]) account.server.carried.set(roomId, [])
    await enter(page, ROOM, OTHER)
    await expect(update(page)).rejects.toThrow('That updated nothing')
  })

  it('can be tried before it’s sent, which keeps nothing', async () => {
    const {page} = await inBoth()
    const before = JSON.stringify(page.own.whole())
    const chats = (n: number) => Array.from({length: n}, (_, i) => ({roomId: `!${i}:x`, id: 'x'}))
    const one = {name: 'Poll', source: SECOND, from: null}
    await page.own.mayAdd(one, [{roomId: ROOM, id: 'x'}])
    expect([JSON.stringify(page.own.whole()), page.own.hasCode(page.own.whole()[0].hash)]).toEqual([before, true])
    await expect(page.own.mayAdd(one, chats(200))).rejects.toThrow('You have too many extensions')
    vi.stubGlobal('caches', {open: async () => { throw new Error('This device is full.') }})
    await expect(page.own.mayAdd(one, [])).rejects.toThrow('This device is full.')
  })

  it('asks as always where only another one works, or theirs works only elsewhere', async () => {
    const page = await account.createDevice().open()
    await page.own.put({...own(FIRST.replace('Poll', 'Other')), name: 'Other'}, 'other')
    await put(page, FIRST, [OTHER])
    post(ROOM, FIRST)
    await enter(page, ROOM)
    await page.own.put({...own(SECOND, [OTHER]), posted: [sent(ROOM, SECOND, 2)]}, 'mine')
    await enter(page, ROOM)
    expect(kind(page, ROOM, 2)).toBe('new')
  })
})

it('doesn’t start one again that was removed from its chat, and leaves one alone that nobody knows about', async () => {
  const {device} = await inBoth()
  for (const isOnline of [true, false]) {
    const page = await device.open()
    account.server.carried.set(OTHER, [])
    account.server.online = isOnline
    await put(page, isOnline ? SECOND : THIRD, ['!c:x'])
    const places = page.own.whole().filter(({rooms}) => rooms?.includes(OTHER))
    expect(places.map(each => [each.id, page.own.isOn(each)]), String(isOnline)).toEqual([[`${OTHER} x`, true]])
    expect(page.runs(OTHER)).toEqual([])
  }
})

it('takes the place of one in a chat that wasn’t opened, too', async () => {
  const {device} = await inBoth()
  const page = await device.open()
  await put(page, SECOND, ['!c:x'])
  expect([page.runs(ROOM), page.runs(OTHER)]).toEqual([[SECOND], [SECOND]])
})

it('doesn’t start code again by a yes elsewhere that achat got stuck in there', async () => {
  const {page} = await inBoth()
  for (const [n, source] of [[2, SECOND], [3, THIRD]] as const) {
    post(ROOM, source, n)
    await enter(page, ROOM)
    await yes(page, ROOM, source, n)
    if (n === 2) page.own.stop([page.own.keyOf(`${ROOM} x`)])
  }
  await put(page, SECOND, ['!c:x'])
  expect([page.runs(ROOM), page.own.state(insteadIdOf({roomId: ROOM, id: 'x'})).kind, page.runs(OTHER)]).toEqual([[], 'stuck', [SECOND]])
})

it('is one where a chat has the extension twice, added by two people', async () => {
  const page = await account.createDevice().open()
  const [theirs, twin] = [post(ROOM, FIRST), {id: 'twin', eventId: '$twin', addedBy: '@eve:x'}]
  account.server.inRoom.set('$twin', SECOND)
  page.extensions.follow(ROOM, [theirs, twin])
  await yes(page, ROOM, FIRST)
  await page.extensions.turnOn(ROOM, twin, SECOND)
  await settle()
  expect([page.runs(ROOM), kind(page, ROOM), page.own.list()], 'nothing takes the place of the other one').toEqual([[SECOND], 'off', []])
  page.extensions.turnOff(ROOM, twin)
  await yes(page, ROOM, FIRST)
  account.server.inRoom.set('$twin', FIRST)
  await page.extensions.turnOn(ROOM, twin, FIRST)
  await settle()
  const brings = ['x', 'twin'].map(id => page.extensions.layers.brings(page.own.keyOf(`${ROOM} ${id}`), textLinksFacet))
  expect([brings, kind(page, ROOM), page.extensions.state(ROOM, twin).kind]).toEqual([[true, false], 'on', 'own'])
})

it('reaches the other devices in one step, however long its file takes, but an off at once', async () => {
  const {page} = await inBoth()
  const upload = Promise.withResolvers<void>()
  const long = `long${' '.repeat(50_000)}\n`
  account.server.uploading = upload.promise
  const before = account.server.lists.length
  const turnedOn = page.own.put(own(`${long}${SECOND}`, ['!c:x']), 'mine')
  await turnedOn
  page.extensions.turnOff(OTHER, inRoom(OTHER))
  page.own.turnOff(insteadIdOf({roomId: OTHER, id: 'x'}))
  const told = () => account.server.lists.slice(before).map(list => list!.items)
  const isOnIn = (roomId: string) => told().map(items => items.filter(each => each.rooms?.includes(roomId) && page.own.isOn(each)).length)
  await vi.waitFor(() => expect(isOnIn(OTHER).at(-1)).toBe(0))
  expect(told().at(-1)!.map(({id}) => id).sort()).toEqual([`${ROOM} x`, `${OTHER} x`].sort())
  upload.resolve()
  await settle()
  expect(isOnIn(ROOM), 'it’s never off there').toEqual(told().map(() => 1))
  expect(told().at(-1)!.map(({id}) => id).sort()).toEqual([`${ROOM} x`, `${OTHER} x`, 'mine', insteadIdOf({roomId: ROOM, id: 'x'}), insteadIdOf({roomId: OTHER, id: 'x'})].sort())
})

it('waits for no server that doesn’t answer', async () => {
  const {device} = await inBoth()
  const page = await device.open()
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const ask = vi.spyOn(account.chat.roomExtensions, 'ask').mockReturnValue(new Promise(() => {}))
  const done = page.own.put(own(SECOND), 'mine')
  await vi.waitFor(() => expect(ask).toHaveBeenCalled())
  await vi.advanceTimersByTimeAsync(5001)
  await done
  expect(page.runs()).toEqual([SECOND])
})

it('makes one in place of the chat’s, and not two, if two devices say the same yes without hearing of each other', async () => {
  const {device: phone} = await inBoth()
  const tablet = account.createDevice()
  await follow(await tablet.open())
  const makers = [phone, tablet]
  for (const device of makers) {
    const page = await device.open()
    await enter(page, ROOM, OTHER)
    account.server.online = false
    await put(page, SECOND, ['!c:x'], device === phone ? 'phone' : 'tablet')
    account.close()
    account.server.online = true
  }
  for (const device of [...makers, ...makers]) await device.open()
  const page = await phone.open()
  await enter(page, ROOM, OTHER)
  expect(page.own.list().filter(({rooms}) => rooms?.includes(ROOM))).toHaveLength(1)
  expect(page.runs(ROOM)).toEqual([SECOND])
})

it('changes nothing at all if it can’t be kept', async () => {
  const {page} = await inBoth()
  const all = () => page.own.whole().map(({id, hash, changes, offs}) => [id, hash, changes, offs])
  const before = all()
  vi.stubGlobal('localStorage', {getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error('full') }})
  await expect(page.own.put(own(SECOND), 'mine')).rejects.toThrow('full')
  expect([all(), page.runs(ROOM)]).toEqual([before, [FIRST]])
})

it('runs code once that the person has for everywhere and for one chat, or with the line that sending adds', async () => {
  const page = await account.createDevice().open()
  await put(page, FIRST, [ROOM], 'here')
  await put(page, FIRST)
  const brings = (id: string) => page.extensions.layers.brings(page.own.keyOf(id), textLinksFacet)
  expect([brings('here'), brings('mine'), page.own.state('here').kind]).toEqual([false, true, 'on'])
  post(ROOM, `${FIRST}\n// End`)
  await enter(page, ROOM)
  await yes(page, ROOM, `${FIRST}\n// End`)
  expect([page.runs(ROOM), kind(page, ROOM), page.own.versionsOf('Poll').length]).toEqual([[FIRST], 'own', 1])
  page.own.turnOff('mine')
  expect(page.own.state('here').kind).toBe('starting')
})

it('leaves one alone that only an older list brought, until the person has looked at it', async () => {
  const {page} = await inBoth()
  await put(page, FIRST)
  const other = await account.createDevice().open()
  await other.own.accept(other.own.asking()!, new Set())
  await settle()
  post(ROOM, SECOND, 2)
  await enter(other, ROOM)
  await yes(other, ROOM, SECOND, 2)
  expect([other.runs(ROOM), other.runs(), other.own.state('mine').kind]).toEqual([[SECOND], [], 'new'])
  await enter(other, OTHER)
  expect([other.runs(OTHER), kind(other, OTHER)]).toEqual([[], 'waiting'])
  const third = await account.createDevice().open()
  await third.own.accept(third.own.asking()!, new Set([`${OTHER} x`]))
  await enter(third, ROOM, OTHER)
  await yes(third, ROOM, SECOND, 2)
  expect([third.runs(ROOM), third.runs(OTHER), third.runs()], 'what isn’t looked at takes no place').toEqual([[SECOND], [SECOND], []])
})

describe('the names of chats’ extensions', () => {
  it('are kept with a yes', async () => {
    const {page} = await inBoth()
    expect(page.own.whole().map(({name}) => name)).toEqual(['Poll', 'Poll'])
    expect(account.server.lists.at(-1)!.items.map(({name}) => name)).toEqual(['Poll', 'Poll'])
  })

  it('are read from the code for those from before, without telling anybody of a change', async () => {
    const {device} = await inBoth()
    account.close()
    const place = 'achat.extension own @me:x'
    const stored = JSON.parse(device.stored.get(place)!) as {known?: unknown; extensions: {name: string}[]}
    delete stored.known
    stored.extensions.forEach((each, i) => { each.name = i ? 'As it was called before' : '' })
    device.stored.set(place, JSON.stringify(stored))
    for (const item of account.server.lists.at(-1)!.items as unknown as {name: string}[]) item.name = ''
    const {length} = account.server.lists
    const page = await device.open()
    expect([page.own.placesOf('POLL').length, page.own.placesOf('As it was called before').length, account.server.lists.length]).toEqual([2, 0, length])
    await enter(page, ROOM, OTHER)
    await put(page, SECOND)
    expect([page.runs(ROOM), page.runs(OTHER)]).toEqual([[SECOND], [SECOND]])
  })
})

describe('two versions of one, after two devices decided apart', () => {
  const apart = async () => {
    const {device: phone} = await inBoth()
    const tablet = account.createDevice()
    await follow(await tablet.open())
    const page = await phone.open()
    await enter(page, ROOM, OTHER)
    account.server.online = false
    await put(page, THIRD, ['!d:x'], 'phone')
    account.close()
    account.server.online = true
    await put(await tablet.open(), SECOND, ['!c:x'])
    const there = await phone.open()
    await enter(there, ROOM, OTHER, '!c:x')
    return {phone, page: there}
  }

  it('both go on until the person says which one they want, and then there’s one', async () => {
    const {page} = await apart()
    const versions = page.own.versionsOf('poll')
    const codes = await Promise.all(versions.map(({hash}) => page.own.code(hash)))
    expect([...codes].sort()).toEqual([SECOND, THIRD].sort())
    expect([page.runs('!c:x'), page.runs('!d:x')]).toEqual([[SECOND], [THIRD]])
    const third = versions[codes.indexOf(THIRD)]
    await expect(page.own.agree(third.id, 'other code by now')).rejects.toThrow('changed while you were looking')
    await page.own.agree(third.id, third.hash)
    await settle()
    expect([page.runs(ROOM), page.runs(OTHER), page.runs('!c:x'), page.own.versionsOf('poll').length]).toEqual([[THIRD], [THIRD], [THIRD], 1])
  })
  it('isn’t asked about one that the person hasn’t looked at', async () => {
    await apart()
    const {own: mine} = await account.createDevice().open()
    await mine.accept(mine.asking()!, new Set(['mine', `${ROOM} x`, `${OTHER} x`]))
    await settle()
    const unseen = mine.list().find(({id}) => id === 'phone')!
    expect(mine.versionsOf('poll').map(({id}) => id)).toEqual(['mine'])
    await expect(mine.agree('phone', unseen.hash)).rejects.toThrow('changed while you were looking')
  })
  it('isn’t chosen without its code on this device', async () => {
    await inBoth()
    const {own: mine} = await account.createDevice().open()
    await mine.accept(mine.asking()!, new Set(mine.asking()!.items.map(({id}) => id)))
    const [one] = mine.versionsOf('poll')
    await expect(mine.agree(one.id, one.hash)).rejects.toThrow('This device doesn’t have its code yet.')
  })
  it('turns on the one that’s off as the version for all', async () => {
    const {page} = await apart()
    page.own.turnOff('mine')
    const [mine] = page.own.list().filter(({id}) => id === 'mine')
    await page.own.turnOn(mine)
    await settle()
    expect(['!c:x', ROOM, OTHER, '!d:x'].map(roomId => page.runs(roomId))).toEqual([[SECOND], [SECOND], [SECOND], [SECOND]])
  })
  it('lets one that’s for more places from now on be the version for all', async () => {
    const {page} = await apart()
    await page.own.setRooms('mine', null)
    await settle()
    expect(['!c:x', ROOM, OTHER, '!d:x'].map(roomId => page.runs(roomId))).toEqual([[SECOND], [SECOND], [SECOND], [SECOND]])
  })
  it('says nothing of one that was removed meanwhile', async () => {
    const {page} = await apart()
    const done = page.own.setRooms('mine', null)
    page.own.remove('mine')
    await expect(done).rejects.toThrow('changed while you were looking')
    expect(page.own.list().some(({id}) => id === 'mine')).toBe(false)
  })
})

describe('updating without asking', () => {
  const allow = (page: Page, n = 1, source = FIRST) => page.own.ofRooms.taking.allow(ROOM, inRoom(ROOM, n), {source, version: `version ${inRoom(ROOM, n).eventId}`, people: ['@bob:x']})
  const people = (page: Page, n = 1) => page.own.ofRooms.taking.people(ROOM, inRoom(ROOM, n))
  const hasEnded = (page: Page) => page.own.ofRooms.taking.hasEnded(ROOM, inRoom(ROOM))
  const alone = async () => {
    post(ROOM, FIRST)
    const device = account.createDevice()
    const page = await device.open()
    await enter(page, ROOM)
    await yes(page, ROOM, FIRST)
    return {device, page}
  }

  it('can’t be allowed for one that they have elsewhere, too', async () => {
    const {page} = await inBoth()
    await expect(allow(page)).rejects.toThrow('You also have this outside this chat.')
    page.extensions.turnOff(OTHER, inRoom(OTHER))
    await allow(page)
    expect(people(page)).toEqual(['@bob:x'])
  })
  it.each([
    ['as their own, also one that’s off', async (page: Page) => {
      await put(page, FIRST, ['!c:x'])
      page.own.turnOff('mine')
    }],
    ['in another chat', async (page: Page) => {
      post(OTHER, FIRST)
      await enter(page, OTHER)
      await yes(page, OTHER, FIRST)
    }],
  ])('ends for good once they have it %s, and says so', async (_, add) => {
    const {page} = await alone()
    await allow(page)
    expect([people(page), hasEnded(page)]).toEqual([['@bob:x'], false])
    await add(page)
    expect([people(page), hasEnded(page)]).toEqual([null, true])
    post(ROOM, SECOND, 2)
    await enter(page, ROOM)
    expect([page.runs(ROOM), kind(page, ROOM, 2)]).toEqual([[FIRST], 'changed'])
    page.own.list().forEach(({id}) => page.own.remove(id))
    page.extensions.turnOff(OTHER, inRoom(OTHER))
    await settle()
    expect([people(page, 2), hasEnded(page), page.runs(ROOM)], 'also if that goes again').toEqual([null, false, [FIRST]])
  })
  it('asks as long as nobody knows whether another chat still has it', async () => {
    const {device, page} = await inBoth()
    account.server.carried.set(OTHER, [])
    await enter(page, OTHER)
    await allow(page)
    const renamed = '/** @name Renamed */'
    post(ROOM, renamed, 2)
    const ask = vi.spyOn(account.chat.roomExtensions, 'ask').mockRejectedValue(new Error('The server doesn’t say.'))
    for (const has of [FIRST, renamed]) {
      const again = await device.open()
      await enter(again, ROOM)
      expect(again.runs(ROOM)).toEqual([has])
      ask.mockRestore()
    }
  })
  it('asks about a version that’s called like another one that they have', async () => {
    const {page} = await alone()
    await allow(page)
    await page.own.put({name: 'Links', source: '/** @name Links */', rooms: ['!c:x']}, 'links')
    post(ROOM, '/** @name links */ // other', 2)
    await enter(page, ROOM)
    expect([page.runs(ROOM), kind(page, ROOM, 2)]).toEqual([[FIRST], 'changed'])
  })
  it('goes back to one that was off without turning it on', async () => {
    const {device: phone, page} = await alone()
    await allow(page)
    const tablet = account.createDevice()
    const there = await tablet.open()
    await follow(there)
    await enter(there, ROOM)
    there.own.stop([there.own.keyOf(`${ROOM} x`)])
    post(ROOM, SECOND, 2)
    await enter(await phone.open(), ROOM)
    const again = await tablet.open()
    await enter(again, ROOM)
    const [news] = again.own.ofRooms.taking.news()
    expect(news.wasOff).toBe(true)
    await again.own.ofRooms.taking.goBack(ROOM, news, news.came)
    await settle()
    expect([again.runs(ROOM), again.own.list().map(each => [each.id, again.own.isOn(each)])]).toEqual([[], [[insteadIdOf({roomId: ROOM, id: 'x'}), false]]])
  })
})

it('may go on replying with what the person allowed for this code, whichever one of theirs runs', async () => {
  const page = await account.createDevice().open()
  await put(page, FIRST, [ROOM], 'here')
  const [{hash}] = page.own.list()
  page.own.answers.allow('here', ROOM, {hash, name: 'Poll', isOpen: false})
  await put(page, FIRST)
  const as = (roomId: string) => page.own.answers.as(page.own.keyOf('mine'), roomId)
  expect([as(ROOM), as(OTHER)]).toEqual(['Poll', null])
})

describe('a no that somebody says meanwhile', () => {
  const INSTEAD = insteadIdOf({roomId: ROOM, id: 'x'})
  /** The tablet says it without having heard of the yes on the phone, which opens first again. */
  const without = async (say: (page: Page) => unknown) => {
    const {device: phone} = await inBoth()
    const tablet = account.createDevice()
    await follow(await tablet.open())
    await enter(await phone.open(), ROOM, OTHER)
    account.server.online = false
    const there = await tablet.open()
    await enter(there, ROOM, OTHER)
    await say(there)
    account.close()
    account.server.online = true
    await put(await phone.open(), SECOND, ['!c:x'])
    const pages = []
    for (const device of [tablet, phone, tablet]) {
      const page = await device.open()
      await enter(page, ROOM, OTHER)
      pages.push([page.runs(ROOM), page.runs(OTHER), page.runs('!c:x')])
    }
    return {phone, tablet, pages}
  }

  it.each([
    ['in one chat', (page: Page) => page.extensions.turnOff(ROOM, inRoom(ROOM)), [SECOND]],
    ['to all of them', (page: Page) => page.own.removeAll('poll'), []],
  ])('counts for what takes the place of a chat’s, too: %s', async (_, say, inOther) => {
    const {phone, tablet, pages} = await without(say)
    expect(pages).toEqual([1, 2, 3].map(() => [[], inOther, [SECOND]]))
    const again = await tablet.open()
    await enter(again, ROOM, OTHER)
    again.extensions.turnOff(ROOM, inRoom(ROOM))
    await settle()
    expect(again.runs(ROOM), 'also if it’s said again').toEqual([])
    const page = await phone.open()
    await page.own.turnOn(page.own.list().find(({id}) => id === INSTEAD)!)
    await settle()
    expect(page.runs(ROOM), 'until somebody who knows of it says yes').toEqual([SECOND])
  })
  it('counts also if what took its place was removed before, and another device is just bringing it back', async () => {
    const {device: phone, page} = await inBoth()
    await put(page, SECOND, ['!c:x'])
    post(ROOM, SECOND, 2)
    await enter(page, ROOM)
    await yes(page, ROOM, SECOND, 2)
    page.own.remove(INSTEAD)
    await settle()
    const tablet = account.createDevice()
    await follow(await tablet.open())
    const back = await phone.open()
    await enter(back, ROOM)
    account.server.online = false
    await put(back, THIRD, ['!c:x'])
    account.close()
    const there = await tablet.open()
    await enter(there, ROOM)
    account.server.online = true
    there.own.removeAll('poll')
    await settle()
    for (const device of [phone, tablet]) {
      const now = await device.open()
      await enter(now, ROOM)
      expect(now.runs(ROOM)).toEqual([])
    }
  })
  it('ends nothing if they turned it on again there', async () => {
    const {pages} = await without(async page => {
      page.extensions.turnOff(ROOM, inRoom(ROOM))
      await yes(page, ROOM, FIRST)
    })
    expect(pages.at(-1)).toEqual([[SECOND], [SECOND], [SECOND]])
  })
  it('isn’t a no to theirs if it’s only about the chat’s one, which they saw was off', async () => {
    const {device: phone, page} = await inBoth()
    await put(page, SECOND, ['!c:x'])
    page.extensions.turnOff(ROOM, inRoom(ROOM))
    await settle()
    const tablet = await account.createDevice().open()
    await follow(tablet)
    await enter(tablet, ROOM)
    const again = await phone.open()
    await enter(again, ROOM)
    expect([tablet.runs(ROOM), again.runs(ROOM)]).toEqual([[SECOND], [SECOND]])
  })

  /** They say yes, and then no before the server has answered what the chats have. */
  const saysNoMeanwhile = async (say: () => unknown, no: () => void) => {
    const answer = Promise.withResolvers<void>()
    const {look} = account.chat.roomExtensions
    const asked = vi.spyOn(account.chat.roomExtensions, 'look').mockImplementation(async (...about) => answer.promise.then(() => look(...about)))
    const done = expect(say()).rejects.toThrow('changed while you were looking')
    await vi.waitFor(() => expect(asked).toHaveBeenCalled())
    no()
    answer.resolve()
    await done
  }
  it.each([
    ['off', (page: Page) => page.own.turnOff('mine')],
    ['removed', (page: Page) => page.own.remove('mine')],
  ])('holds while a new version of theirs waits for what the chats have: %s', async (_, no) => {
    const {page} = await inBoth()
    await put(page, FIRST, ['!c:x'])
    await saysNoMeanwhile(() => page.own.put(own(THIRD, ['!c:x']), 'mine'), () => no(page))
    expect(page.runs('!c:x')).toEqual([])
  })
  it.each([
    ['an off', (page: Page) => page.extensions.turnOff(ROOM, inRoom(ROOM, 2)), []],
    ['“Keep mine”', (page: Page) => page.own.ofRooms.keep(ROOM, inRoom(ROOM, 2)), [FIRST]],
  ])('holds while a yes in a chat waits: %s', async (_, no, then) => {
    const {page} = await inBoth()
    post(ROOM, THIRD, 2)
    await enter(page, ROOM)
    await saysNoMeanwhile(() => page.extensions.turnOn(ROOM, inRoom(ROOM, 2), THIRD), () => no(page))
    expect([page.runs(ROOM), page.runs(OTHER)]).toEqual([then, [FIRST]])
  })
  it('holds while going back from a version that came by itself waits', async () => {
    const {page} = await inBoth()
    page.extensions.turnOff(OTHER, inRoom(OTHER))
    await page.own.ofRooms.taking.allow(ROOM, inRoom(ROOM), {source: FIRST, version: `version ${inRoom(ROOM).eventId}`, people: ['@bob:x']})
    post(ROOM, SECOND, 2)
    await enter(page, ROOM)
    await put(page, SECOND, ['!c:x'])
    const [news] = page.own.ofRooms.taking.news()
    post(OTHER, SECOND, 2)
    await enter(page, OTHER)
    await yes(page, OTHER, SECOND, 2)
    await saysNoMeanwhile(() => page.own.ofRooms.taking.goBack(ROOM, news, news.came), () => page.extensions.turnOff(ROOM, inRoom(ROOM, 2)))
    expect(page.runs(ROOM)).toEqual([])
  })
})

describe('what other devices hear while the file of one of theirs is on its way', () => {
  const LONG = `${FIRST}${' '.repeat(50_000)}`
  const uploading = async () => {
    post(ROOM, LONG)
    const phone = account.createDevice()
    const page = await phone.open()
    await enter(page, ROOM)
    await yes(page, ROOM, LONG)
    await page.own.ofRooms.taking.allow(ROOM, inRoom(ROOM), {source: LONG, version: `version ${inRoom(ROOM).eventId}`, people: ['@bob:x']})
    const tablet = account.createDevice()
    await follow(await tablet.open())
    const again = await phone.open()
    await enter(again, ROOM)
    vi.spyOn(account.chat.ownExtensions, 'save').mockReturnValue(new Promise(() => {}))
    return {page: again, tablet}
  }
  const told = () => account.server.lists.at(-1)!.items
  it.each([[LONG, 'the same'], [`${SECOND}${' '.repeat(50_000)}`, 'another']])('is that new versions have to ask again (%#)', async source => {
    const {page, tablet} = await uploading()
    await page.own.put(own(source, ['!c:x']), 'mine')
    await vi.waitFor(() => expect(told()[0].asks).toBeDefined())
    post(ROOM, THIRD, 2)
    const there = await tablet.open()
    await enter(there, ROOM)
    expect([there.runs(ROOM), tablet.ran.has(THIRD), told().length]).toEqual([[LONG], false, 1])
  })
  it('isn’t which version they have by now, but that the next one asks', async () => {
    const {page, tablet} = await uploading()
    const next = `${SECOND}${' '.repeat(50_000)}`
    post(ROOM, next, 2)
    account.server.about.set(inRoom(ROOM, 2).eventId, {trustIssue: {level: 'warning', text: 'Nobody knows who'}}) // so it doesn't come by itself
    await enter(page, ROOM)
    await page.own.put(own(next, ['!c:x']), 'mine')
    await vi.waitFor(() => expect(told()[0].asks).toBeDefined())
    account.server.about.delete(inRoom(ROOM, 2).eventId)
    account.server.about.set(inRoom(ROOM, 2).eventId, {after: `version ${inRoom(ROOM).eventId}`, afterId: inRoom(ROOM).eventId})
    const there = await tablet.open()
    await enter(there, ROOM)
    expect([page.own.whole()[0].hash === told()[0].hash, tablet.ran.has(next), told().length]).toEqual([false, false, 1])
  })
  it('is that they keep the version that they have', async () => {
    const {page, tablet} = await uploading()
    await page.own.put(own(LONG, ['!c:x']), 'mine')
    post(ROOM, THIRD, 2)
    page.extensions.follow(ROOM, [inRoom(ROOM, 2)])
    page.own.ofRooms.keep(ROOM, inRoom(ROOM, 2))
    await vi.waitFor(() => expect(told()[0].kept).toBe(inRoom(ROOM, 2).eventId))
    const there = await tablet.open()
    await enter(there, ROOM)
    expect([there.runs(ROOM), kind(there, ROOM, 2)]).toEqual([[LONG], 'kept'])
  })
})

describe('one from before names were kept', () => {
  /** A device that has neither its name nor its code. */
  const nameless = async () => {
    const {device} = await inBoth()
    account.close()
    for (const item of account.server.lists.at(-1)!.items as unknown as {name: string}[]) item.name = ''
    const page = await account.createDevice().open()
    await follow(page)
    return {device, page}
  }
  it('gets the yes, too, in chats that this device never opened', async () => {
    const {page} = await nameless()
    expect(page.own.placesOf('Poll')).toEqual([])
    await put(page, SECOND, ['!c:x'])
    await enter(page, ROOM, OTHER)
    expect([page.runs(ROOM), page.runs(OTHER)]).toEqual([[SECOND], [SECOND]])
  })
  it('gets a yes to one that’s there already', async () => {
    const {page} = await nameless()
    const look = vi.spyOn(account.chat.roomExtensions, 'look').mockRejectedValue(new Error('not now'))
    await put(page, SECOND, ['!c:x'])
    look.mockRestore()
    const isSaid = page.own.setRooms('mine', ['!c:x', '!d:x'])
    page.own.turnOff('mine')
    await expect(isSaid, 'unless it’s off by then').rejects.toThrow('changed while you were looking')
    await page.own.turnOn(page.own.list()[0])
    await settle()
    await enter(page, ROOM, OTHER)
    expect([page.runs(ROOM), page.runs(OTHER)]).toEqual([[SECOND], [SECOND]])
  })
  it('isn’t called what a message with other code says', async () => {
    const {page} = await nameless()
    for (const roomId of [ROOM, OTHER]) account.server.inRoom.set(inRoom(roomId).eventId, `${FIRST} // the server has other code by now`)
    await put(page, SECOND, ['!c:x'])
    expect(page.own.placesOf('Poll').map(({id}) => id)).toEqual(['mine'])
  })
  it('can be gone back to', async () => {
    const {device} = await inBoth()
    account.close()
    const place = 'achat.extension own @me:x'
    const stored = JSON.parse(device.stored.get(place)!) as {extensions: {name: string}[]}
    stored.extensions.forEach(each => { each.name = '' })
    device.stored.set(place, JSON.stringify(stored))
    for (const item of account.server.lists.at(-1)!.items as unknown as {name: string}[]) item.name = ''
    const page = await device.open()
    await enter(page, ROOM)
    await put(page, SECOND, ['!c:x'])
    await page.own.goBack(insteadIdOf({roomId: ROOM, id: 'x'}))
    await settle()
    expect([page.runs(ROOM), page.runs('!c:x')]).toEqual([[FIRST], [FIRST]])
  })
})

it.each([['one', 'two'], ['two', 'one']])('runs once in a chat that two of theirs with the same code have in common: %s first', async (first, second) => {
  const page = await account.createDevice().open()
  await put(page, FIRST, [ROOM, OTHER], first)
  await put(page, FIRST, [OTHER, '!c:x'], second)
  const [{hash}] = page.own.list()
  page.own.answers.allow(second, OTHER, {hash, name: 'Poll', isOpen: false})
  const {layers} = page.extensions
  const from = () => [ROOM, OTHER, '!c:x'].map(roomId => layers.read(textLinksFacet, roomId).flatMap(layers.broughtBy))
  expect(from()).toEqual([first, first, second].map(id => [page.own.keyOf(id)]))
  expect(page.own.answers.as(page.own.keyOf(first), OTHER), 'whichever one it is').toBe('Poll')
  page.own.turnOff(first)
  await settle()
  expect(from()).toEqual([[], [page.own.keyOf(second)], [page.own.keyOf(second)]])
})

it('doesn’t run beside theirs once one comes back to its chat', async () => {
  const {device} = await inBoth()
  const page = await device.open()
  account.server.carried.set(OTHER, [])
  await put(page, FIRST, ['!c:x'])
  await put(page, SECOND, ['!c:x'])
  await page.own.setRooms('mine', null)
  await settle()
  post(OTHER, FIRST)
  await enter(page, OTHER)
  expect(page.runs(OTHER)).toEqual([SECOND])
})

it('leaves one alone that took the place of a chat’s, and has another name by now', async () => {
  const {page} = await inBoth()
  await put(page, SECOND, ['!c:x'])
  const INSTEAD = {roomId: ROOM, id: 'x'}
  const renamed = '/** @name Survey */'
  await page.own.put({name: 'Survey', source: renamed, rooms: [ROOM]}, insteadIdOf(INSTEAD))
  await yes(page, ROOM, FIRST)
  await put(page, THIRD, ['!c:x'])
  expect([page.runs(ROOM), page.own.list().flatMap(({id, rooms}) => (rooms?.includes(ROOM) ? [id] : []))]).toEqual([[THIRD, renamed].sort(), [insteadIdOf(INSTEAD), insteadIdOf(INSTEAD, 2)]])
  await yes(page, ROOM, FIRST)
  page.own.removeAll('poll')
  await settle()
  expect(page.runs(ROOM), 'nor is it meant by what’s said of the others').toEqual([renamed])
})

it('goes on with another name, whatever another device that hadn’t heard of that says of the chat’s', async () => {
  const {device: phone} = await inBoth()
  const tablet = account.createDevice()
  const apart = await tablet.open()
  await follow(apart)
  await enter(apart, ROOM)
  account.server.online = false
  apart.extensions.turnOff(ROOM, inRoom(ROOM))
  await settle()
  account.close()
  account.server.online = true
  const there = await phone.open()
  await enter(there, ROOM, OTHER)
  await put(there, SECOND, ['!c:x'])
  const renamed = '/** @name Survey */'
  await there.own.put({name: 'Survey', source: renamed, rooms: null}, insteadIdOf({roomId: ROOM, id: 'x'}))
  await settle()
  for (const device of [tablet, phone]) {
    const page = await device.open()
    await enter(page, ROOM, OTHER)
    expect(page.runs('!d:x')).toEqual([renamed])
  }
})

it('goes on where they moved it to, also once it takes the place of the chat’s again', async () => {
  const {page} = await inBoth()
  await put(page, SECOND, ['!c:x'])
  const id = insteadIdOf({roomId: ROOM, id: 'x'})
  await page.own.setRooms(id, ['!d:x'])
  await settle()
  page.extensions.turnOff(OTHER, inRoom(OTHER))
  await yes(page, ROOM, FIRST)
  await put(page, THIRD, ['!c:x'])
  expect([ROOM, '!c:x', '!d:x'].map(roomId => page.runs(roomId))).toEqual([[THIRD], [THIRD], [THIRD]])
})

it('runs the one whose code is still on the device, if two have the same version', async () => {
  const device = account.createDevice()
  const page = await device.open()
  await put(page, FIRST, null, 'everywhere')
  const sent = `${FIRST}\n// End`
  await put(page, sent, [ROOM], 'here')
  expect(page.runs(ROOM)).toHaveLength(1)
  account.close()
  account.server.online = false
  const place = 'achat.extension own @me:x'
  const stored = JSON.parse(device.stored.get(place)!) as {code: Record<string, string>}
  delete stored.code[await hashOf(FIRST)]
  device.stored.set(place, JSON.stringify(stored))
  const after = await device.open()
  expect([after.runs(ROOM), after.runs(OTHER)]).toEqual([[sent], []])
})

it('waits for no storage that hangs', async () => {
  const {device} = await inBoth()
  account.close()
  const place = 'achat.extension own @me:x'
  const stored = JSON.parse(device.stored.get(place)!) as {known?: unknown}
  delete stored.known
  device.stored.set(place, JSON.stringify(stored))
  vi.stubGlobal('caches', {open: async () => ({put: async () => {}, delete: async () => true, match: () => new Promise(() => {})})})
  const extensions = createExtensions({runtime: resolveFacetRuntimeSync([]), userId: '@me:x', safe: false, load: async () => ({default: () => []})})
  const disconnect = extensions.connect(account.chat)
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const done = extensions.own.put(own(SECOND), 'mine')
  let isDone = false
  void done.then(() => { isDone = true })
  while (!isDone) {
    await new Promise(resolve => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(500)
  }
  expect(extensions.own.list().map(({id}) => id)).toEqual(['mine'])
  disconnect()
  extensions.dispose()
})

describe('pictures of a version', () => {
  const seeds = () => pictureOf(new Uint8Array([1]), undefined, {caption: 'Seeds'})
  const shownIn = (page: Page, id: string) => page.own.pictures(page.own.whole().find(each => each.id === id)!)
  const instead = insteadIdOf({roomId: OTHER, id: 'x'})

  it('come with a yes in a chat to all of their own that get it, also where that takes the place of a chat’s one', async () => {
    const {page} = await inBoth()
    await put(page, FIRST, ['!c:x'])
    const pictures = [await seeds()]
    const now = post(ROOM, SECOND, 2)
    await enter(page, ROOM)
    await page.extensions.turnOn(ROOM, now, SECOND, {version: `version ${now.eventId}`, isNext: true, pictures})
    await settle()
    expect([page.runs(OTHER), page.runs('!c:x')]).toEqual([[SECOND], [SECOND]])
    expect([await shownIn(page, instead), await shownIn(page, 'mine')]).toEqual([pictures, pictures])
    expect([...account.server.pictures.values()]).toContainEqual(pictures)
  })
  it.each([true, false])('come from the chat’s message where the person chooses its version for all places, as long as it still says that code: %s', async isSame => {
    const pictures = [await seeds()]
    const now = post(ROOM, SECOND)
    account.server.about.set(now.eventId, {pictures})
    const [phone, tablet] = [account.createDevice(), account.createDevice()]
    await put(await phone.open(), FIRST, ['!d:x'], 'other')
    await follow(await tablet.open())
    account.server.online = false
    await put(await phone.open(), FIRST, ['!c:x'])
    account.close()
    account.server.online = true
    const there = await tablet.open()
    there.own.remove('other')
    await enter(there, ROOM)
    await yes(there, ROOM, SECOND)
    account.close()
    const page = await phone.open()
    await enter(page, ROOM)
    const chats = page.own.versionsOf('poll').find(({carried}) => carried)!
    expect([page.runs('!c:x'), page.runs(ROOM)]).toEqual([[FIRST], [SECOND]])
    if (!isSame) account.server.about.set(now.eventId, {pictures, hash: 'other code by now'})
    await page.own.agree(chats.id, chats.hash)
    await settle()
    expect(page.runs('!c:x')).toEqual([SECOND])
    expect(await shownIn(page, 'mine')).toEqual(isSame ? pictures : [])
  })
  it('stay as earlier ones with each of their own, also if the one where they say yes never had any', async () => {
    const page = await account.createDevice().open()
    const pictures = [await seeds()]
    await page.own.put({...own(FIRST, ['!c:x']), pictures}, 'mine')
    await put(page, SECOND, ['!d:x'], 'other')
    expect(await shownIn(page, 'mine')).toEqual([{...pictures[0], isEarlier: true}])
  })
  it.each([['@ann:x', 1], ['@eve:x', 0]])('stay after the one press for all places only with a version by the same person: %s', async (id, n) => {
    const page = await account.createDevice().open()
    const from = (id: string) => ({id, name: 'Somebody', isChanged: false, isSure: true})
    await page.own.put({...own(FIRST, ['!c:x']), from: from('@ann:x'), pictures: [await seeds()]}, 'mine')
    await page.own.putInAll({name: 'Poll', source: SECOND, from: from(id), posted: []})
    expect(page.runs('!c:x')).toEqual([SECOND])
    expect(await shownIn(page, 'mine')).toHaveLength(n)
  })
})

describe('a “Keep mine” in a chat without a connection', () => {
  /** On in one chat on both devices, and then the phone keeps it while the chat has the next version. */
  const keeping = async (kept: string, next: string) => {
    post(ROOM, kept)
    const [phone, tablet] = [account.createDevice(), account.createDevice()]
    const first = await phone.open()
    await enter(first, ROOM)
    await yes(first, ROOM, kept)
    await follow(await tablet.open())
    post(ROOM, next, 2)
    const page = await phone.open()
    await enter(page, ROOM)
    account.server.online = false
    page.own.ofRooms.keep(ROOM, inRoom(ROOM, 2))
    await settle()
    account.close()
    account.server.online = true
    const there = await tablet.open()
    await enter(there, ROOM)
    const runs = async () => {
      const both = []
      for (const device of [phone, tablet, phone]) {
        const each = await device.open()
        await enter(each, ROOM)
        both.push(each.runs(ROOM))
      }
      return both
    }
    return {there, runs}
  }

  it('counts for no more than what’s said there for all places', async () => {
    const {there, runs} = await keeping(FIRST, SECOND)
    await put(there, SECOND, ['!c:x'])
    post(ROOM, THIRD, 3)
    await enter(there, ROOM)
    await put(there, THIRD, ['!c:x'])
    expect(there.own.placesOf('poll').map(({id, isOn}) => [id, isOn]), 'the chat’s own').toEqual([[`${ROOM} x`, true], ['mine', true]])
    expect(await runs()).toEqual([[THIRD], [THIRD], [THIRD]])
  })

  it('counts for less than the version that they then send to the chat from elsewhere', async () => {
    const {there, runs} = await keeping(FIRST, SECOND)
    await there.own.putInAll({name: 'Poll', source: THIRD, from: null, posted: [sent(ROOM, THIRD, 3)]})
    await settle()
    expect(await runs()).toEqual([[THIRD], [THIRD], [THIRD]])
  })

  it('counts for less than the version that they then chose of two', async () => {
    const {there, runs} = await keeping(SECOND, FIRST) // with as many changes, the one that the phone kept would come first
    await yes(there, ROOM, FIRST, 2)
    const list = account.server.lists.at(-1)!
    account.server.code.set('place', THIRD)
    account.server.lists.push({...list, revision: list.revision + 1, items: [...list.items, {id: 'mine', carried: null, name: 'Poll', from: null, hash: await hashOf(THIRD), at: 'place', rooms: ['!c:x'], removed: false, changes: 1, offs: {}}]})
    await account.tell()
    const [chosen] = there.own.versionsOf('poll').filter(({carried}) => carried)
    expect(there.own.versionsOf('poll')).toHaveLength(2)
    await there.own.agree(chosen.id, chosen.hash)
    await settle()
    expect(await runs()).toEqual([[FIRST], [FIRST], [FIRST]])
  })
})

it('runs the one that may reply by itself where a chat has the same code twice, and else the first', async () => {
  const page = await account.createDevice().open()
  const twin = {id: 'twin', eventId: '$twin', addedBy: '@eve:x'}
  account.server.inRoom.set('$twin', FIRST)
  page.extensions.follow(ROOM, [twin])
  await page.extensions.turnOn(ROOM, twin, FIRST)
  const id = `${ROOM} twin`
  page.own.answers.allow(id, ROOM, {hash: await hashOf(FIRST), name: 'Poll', isOpen: false})
  page.extensions.follow(ROOM, [post(ROOM, FIRST), twin])
  await yes(page, ROOM, FIRST)
  const now = () => [page.runs(ROOM), page.own.answers.as(page.own.keyOf(id), ROOM), page.extensions.state(ROOM, twin).kind, kind(page, ROOM)]
  expect(now()).toEqual([[FIRST], 'Poll', 'on', 'own'])
  expect(page.own.answers.as(page.own.keyOf(`${ROOM} x`), ROOM), 'they’ve allowed it for no other').toBeNull()
  page.own.answers.stop(id, ROOM)
  await settle()
  expect(now()).toEqual([[FIRST], null, 'own', 'on'])
})
