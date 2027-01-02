import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {RoomExtension} from '@/chat/api'
import {textLinksFacet} from '../extensionPoints'
import {insteadIdOf} from './agree'
import {createAccount} from './own.testing'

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
  const sent = (roomId: string, source: string, n: number) => ({roomId, extension: post(roomId, source, n), version: `version ${inRoom(roomId, n).eventId}`})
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
  expect([other.runs(OTHER), kind(other, OTHER)]).toEqual([[], 'new'])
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
