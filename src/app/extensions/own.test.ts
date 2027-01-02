import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {Another, Refused} from '@/chat/codeFiles'
import {pictureOf} from '@/chat/extensionPictures.testing'
import {hashOf} from '@/chat/hash'
import {Larger} from '../../../shared/codeFile'
import {forgetExtensions} from './code'
import {isOn} from './merge'
import {createAccount} from './own.testing'

const [ROOM, OTHER] = ['!a:x', '!b:x']
const put = (source: string, rooms: readonly string[] | null = null) => ({name: source, source, rooms})
let account: ReturnType<typeof createAccount>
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
const agree = async ({own}: Awaited<ReturnType<ReturnType<typeof account.createDevice>['open']>>) => {
  const asked = own.asking()!
  await own.accept(asked, new Set(asked.items.map(({id}) => id)))
  await settle()
}
/** As the page about extensions has it on the screen. */
const shownIn = ({own}: Pick<Awaited<ReturnType<ReturnType<typeof account.createDevice>['open']>>, 'own'>, id = 'one') => own.list().find(each => each.id === id)!
/** Two devices that share a list with one extension, `one`. */
const sharing = async () => {
  const [phone, tablet] = [account.createDevice(), account.createDevice()]
  await (await phone.open()).own.put(put('code'), 'one')
  await settle()
  await agree(await tablet.open())
  return {phone, tablet}
}

describe('what’s on of a chat’s extensions', () => {
  const [poll, seeds] = ['poll', 'seeds'].map(id => ({id, eventId: `$${id}`, addedBy: '@bob:x'}))
  const inUse = ({own}: Pick<Awaited<ReturnType<ReturnType<typeof account.createDevice>['open']>>, 'own'>) => Object.fromEntries([...own.ofRooms.inUse()].map(([roomId, on]) => [roomId, on && Object.fromEntries(on)]))
  const open = async () => {
    const page = await account.createDevice().open()
    page.extensions.follow(ROOM, [poll, seeds])
    await page.extensions.turnOn(ROOM, poll, 'poll')
    return page
  }

  it('is the version that they have, also after another one came and where theirs is off, without their own', async () => {
    const page = await open()
    await page.own.put(put('mine', [OTHER]), 'one')
    expect(inUse(page)).toEqual({[ROOM]: {poll: '$poll'}})
    page.extensions.follow(ROOM, [{...poll, eventId: '$newer'}, seeds])
    page.extensions.turnOff(ROOM, seeds)
    expect(inUse(page)).toEqual({[ROOM]: {poll: '$poll', seeds: null}})
    page.extensions.turnOff(ROOM, poll)
    expect(inUse(page)).toEqual({[ROOM]: {poll: null, seeds: null}})
  })

  it('has to be told where they decided it on this device, until it is, also after a restart', async () => {
    const device = account.createDevice()
    const page = await device.open()
    const due = (from = page) => from.own.ofRooms.toTell()
    page.extensions.follow(ROOM, [poll, seeds])
    await page.own.put(put('mine', [OTHER]), 'one')
    page.extensions.turnOff(ROOM, seeds)
    expect(due(), 'it was never on').toEqual([])
    await page.extensions.turnOn(ROOM, poll, '/** @name Poll */')
    expect(due()).toEqual([ROOM])
    await settle()
    const again = await device.open()
    expect(due(again)).toEqual([ROOM])
    again.own.ofRooms.told(ROOM)
    expect(due(again)).toEqual([])
    again.own.removeAll('Poll')
    expect([due(again), inUse(again)]).toEqual([[ROOM], {[ROOM]: {poll: null, seeds: null}}])
  })

  it('leaves out what the chat has no more', async () => {
    const page = await open()
    page.extensions.follow(ROOM, [seeds])
    expect(inUse(page)).toEqual({})
  })

  it('isn’t known on a device that waits for the account’s list, or for a look at the code', async () => {
    const first = await open()
    await settle()
    expect(first.own.isFollowing()).toBe(true)
    const page = await account.createDevice().open()
    expect([page.own.isFollowing(), inUse(page)]).toEqual([false, {}])
    await page.own.accept(page.own.asking()!, new Set())
    expect([page.own.isFollowing(), inUse(page)]).toEqual([true, {[ROOM]: null}])
    account.server.lists.push({...account.server.lists.at(-1)!, id: 'another', revision: 9})
    await account.tell()
    expect(page.own.isFollowing(), 'once the account has another list').toBe(false)
  })
})

it('runs what the person turned on, everywhere or only in the rooms they named', async () => {
  const {own, runs} = await account.createDevice().open()
  await own.put(put('all'), 'one')
  await own.put(put('here', [ROOM]), 'two')
  await settle()
  expect([runs(), runs(ROOM), runs(OTHER)]).toEqual([['all'], ['all', 'here'], ['all']])
  own.setRooms('two', [OTHER])
  await settle()
  expect([runs(ROOM), runs(OTHER)]).toEqual([['all'], ['all', 'here']])
  expect(own.isUntold()).toBe(false)
})

it('knows on all devices whose one was, until there’s code from somebody else', async () => {
  const {phone, tablet} = await sharing()
  const ann = {id: '@ann:x', name: 'Ann', isChanged: false, isSure: true}
  await (await phone.open()).own.put({...put('hers'), from: ann}, 'one')
  await settle()
  const {own} = await tablet.open()
  expect(shownIn({own}).from).toEqual(ann)
  own.setRooms('one', [ROOM])
  own.turnOff('one')
  await settle()
  expect(shownIn(await phone.open())).toMatchObject({from: ann, rooms: [ROOM]})
  await (await tablet.open()).own.put(put('typed'), 'one')
  await settle()
  expect(shownIn(await phone.open()).from).toBeNull()
  const last = await tablet.open()
  await last.own.put({...put('hers'), from: ann}, 'one')
  last.own.remove('one')
  await settle()
  expect(JSON.stringify(account.server.lists.at(-1)), 'nor does the account keep it').not.toContain('Ann')
})

it('gets a list well that couldn’t be saved, because a kept name has half of a character in it', async () => {
  const {update} = account.chat.ownExtensions
  vi.spyOn(account.chat.ownExtensions, 'update').mockImplementation(make => update(now => {
    const next = make(now)
    if (next?.items.some(({name}) => !name.isWellFormed())) throw new Error('unexpected end of hex escape') // as the engine
    return next
  }))
  const device = account.createDevice()
  const before = await device.open()
  await before.own.put({...put('code'), name: 'Thumbs \ud83d…'}, 'one')
  await settle()
  expect(account.server.lists).toEqual([null])
  const {own, runs} = await device.open()
  await own.put(put('second'), 'two')
  own.turnOff('one')
  await settle()
  expect(runs()).toEqual(['second'])
  expect(account.server.lists.at(-1)!.items.map(({name, offs}) => [name, isOn({offs})])).toEqual([['Thumbs \ufffd…', false], ['second', true]])
})

it('has followed no list before if its own first one never got to the account', async () => {
  const update = vi.spyOn(account.chat.ownExtensions, 'update').mockImplementation(async make => {
    make(null)
    throw new Error('no connection')
  })
  const [phone, tablet] = [account.createDevice(), account.createDevice()]
  await (await phone.open()).own.put(put('mine'), 'one')
  await settle()
  update.mockRestore()
  await (await tablet.open()).own.put(put('code'), 'two')
  await settle()
  const page = await phone.open()
  expect([page.own.asking() !== null, page.own.hasFollowed()]).toEqual([true, false])
  await agree(page)
  expect([page.own.asking(), page.own.hasFollowed()]).toEqual([null, true])
})

it('keeps them in their order, whichever is changed', async () => {
  const {own} = await account.createDevice().open()
  await own.put(put('first'), 'one')
  await own.put(put('second'), 'two')
  own.turnOff('one')
  own.setRooms('one', [ROOM])
  await own.put(put('newer'), 'one')
  expect(own.list().map(({name}) => name)).toEqual(['newer', 'second'])
})

it('starts from its own copy, without a connection', async () => {
  const device = account.createDevice()
  await (await device.open()).own.put(put('code'), 'one')
  await settle()
  account.server.online = false
  expect((await device.open()).runs()).toEqual(['code'])
})

it('runs nothing from another device until the person has seen it, and then what they saw', async () => {
  await (await account.createDevice().open()).own.put(put('code'), 'one')
  await settle()
  const tablet = account.createDevice()
  const {own, runs} = await tablet.open()
  const asked = own.asking()!
  expect(asked.items.map(({name}) => name)).toEqual(['code'])
  await own.put(put('mine'), 'two')
  await settle()
  expect([runs(), [...tablet.ran], own.asking()], 'its own runs, and nothing else').toEqual([['mine'], ['mine'], asked])
  await expect(own.accept({...asked, revision: 0}, new Set(['one']))).rejects.toThrow('changed while you were looking')
  expect(runs()).toEqual(['mine'])
  await agree({own} as never)
  expect([runs(), own.asking(), own.isUntold()], 'both are kept').toEqual([['code', 'mine'], null, false])
})

it('runs nothing from a list that arrives while it saves its own', async () => {
  await (await account.createDevice().open()).own.put(put('code'), 'one')
  await settle()
  const list = account.server.lists.at(-1)!
  account.server.lists.push(null)
  const tablet = account.createDevice()
  const {own, runs} = await tablet.open()
  account.server.meanwhile = async () => { account.server.lists.push(list) }
  await own.put(put('mine'), 'two')
  await settle()
  expect([runs(), [...tablet.ran], own.asking()?.items.map(({id}) => id)]).toEqual([['mine'], ['mine'], ['one']])
  expect(account.server.lists.at(-1), 'nor does it write over it').toEqual(list)
})

it('doesn’t tell other devices to run what the person hasn’t decided about', async () => {
  const {phone, tablet} = await sharing()
  const list = account.server.lists.at(-1)!
  const unknown = {...list.items[0], id: 'zero'}
  const {own, runs} = await phone.open()
  own.setRooms('one', [ROOM])
  await settle()
  account.server.shows = {...list, items: [...list.items, unknown]} // older than what the phone has
  await account.tell()
  expect([runs(ROOM), own.state('zero').kind]).toEqual([['code'], 'new'])
  expect(account.server.lists.at(-1)!.items.map(({id}) => id)).toEqual(['one'])
  const second = await tablet.open()
  expect(second.own.list().map(({id}) => id)).toEqual(['one'])
  const third = await phone.open()
  third.own.turnOn(shownIn(third, 'zero'), unknown.hash)
  await settle()
  expect((await tablet.open()).own.list().map(({id}) => id).sort()).toEqual(['one', 'zero'])
})

it('asks before it runs anything, also after it saw a list where nothing was left', async () => {
  const phone = await account.createDevice().open()
  await phone.own.put(put('code'), 'one')
  await settle()
  const old = account.server.lists.at(-1)!
  phone.own.remove('one')
  await settle()
  const empty = account.server.lists.at(-1)!
  const tablet = account.createDevice()
  const {own, runs} = await tablet.open()
  await own.put(put('mine'), 'two')
  await settle()
  account.server.shows = {...old, revision: empty.revision + 1}
  await account.tell()
  expect([runs(), [...tablet.ran], own.asking()?.items.map(({id}) => id)]).toEqual([['mine'], ['mine'], ['one']])
})

it('puts code back into the account that got lost there, and gets back what the browser lost', async () => {
  const device = account.createDevice()
  await (await device.open()).own.put(put('code'), 'one')
  await settle()
  account.server.code.clear()
  await device.open()
  await settle()
  expect([...account.server.code.values()]).toEqual(['code'])
  device.kept.clear()
  expect((await device.open()).runs()).toEqual(['code'])
})

it('doesn’t try again and again when the server refuses', async () => {
  const update = vi.spyOn(account.chat.ownExtensions, 'update').mockRejectedValue(new Error('too large'))
  const {own} = await account.createDevice().open()
  await own.put(put('code'), 'one')
  for (let i = 0; i < 10; i++) await account.tell()
  expect(update).toHaveBeenCalledOnce()
  update.mockRestore()
  dispatchEvent(new Event('online'))
  await settle()
  expect(own.isUntold()).toBe(false)
})

it('names no code in the account that isn’t there, when more is decided while it saves', async () => {
  const {own} = await account.createDevice().open()
  account.server.meanwhile = () => own.put(put('second'), 'two')
  await own.put(put('first'), 'one')
  await settle()
  const places = account.server.lists.flatMap(list => list?.items.map(({at}) => at) ?? [])
  expect(new Set(places).size).toBe(2)
  expect(places.filter(at => !account.server.code.has(at))).toEqual([])
})

it('leaves off one whose code couldn’t be shown, until it has been', async () => {
  await (await account.createDevice().open()).own.put(put('code'), 'one')
  await settle()
  const [[at, source]] = account.server.code
  account.server.code.clear()
  const {own, runs} = await account.createDevice().open()
  await own.accept(own.asking()!, new Set())
  account.server.code.set(at, source)
  await account.tell()
  own.setRooms('one', null) // anything that makes it look again
  await settle()
  expect([runs(), own.state('one').kind]).toEqual([[], 'new'])
  expect(() => own.turnOn(shownIn({own}), 'something else')).toThrow('changed while you were looking')
  own.turnOn(shownIn({own}), await hashOf(source))
  await settle()
  expect(runs()).toEqual(['code'])
})

it.each<[string, (own: Awaited<ReturnType<ReturnType<typeof account.createDevice>['open']>>['own']) => unknown]>([
  ['new code', own => own.put(put('better'), 'one')], ['another place', own => own.setRooms('one', [ROOM])], ['an end to it', own => own.remove('one')],
])('turns on only what was on the screen, though another device brought %s under the finger', async (_, change) => {
  const {phone, tablet} = await sharing()
  const before = await phone.open()
  before.own.turnOff('one')
  await settle()
  const shown = shownIn(before)
  const there = await tablet.open()
  await settle()
  await change(there.own)
  there.own.turnOff('one')
  await settle()
  const here = await phone.open()
  await settle()
  expect(() => here.own.turnOn(shown, shown.hash)).toThrow('changed while you were looking')
  expect([here.runs(), here.runs(ROOM)]).toEqual([[], []])
})

it('puts off only the list that was on the screen', async () => {
  const {own} = await (async () => {
    await (await account.createDevice().open()).own.put(put('code'), 'one')
    await settle()
    return account.createDevice().open()
  })()
  own.putOff({...own.asking()!, id: 'the one before'})
  expect(own.isPutOff()).toBe(false)
  own.putOff(own.asking()!)
  expect(own.isPutOff()).toBe(true)
})

it('follows what another device decides, and leaves the old code only here, for going back to', async () => {
  const {phone, tablet} = await sharing()
  const first = await phone.open()
  first.own.turnOff('one')
  await settle()
  expect((await tablet.open()).runs()).toEqual([])
  await (await phone.open()).own.put(put('better'), 'one')
  await settle()
  const {runs} = await tablet.open()
  expect([runs(), [...tablet.kept.values()]]).toEqual([['better'], ['code', 'better']])
  await phone.open()
  expect([...account.server.code.values()]).toEqual(['better'])
})

it('takes nothing back that was switched off or removed, when the server shows an older list', async () => {
  const device = account.createDevice()
  const {own, runs} = await device.open()
  await own.put(put('code'), 'one')
  await own.put(put('other'), 'two')
  await settle()
  const old = account.server.lists.at(-1)!
  own.turnOff('one')
  own.remove('two')
  await settle()
  account.server.shows = old
  await account.tell()
  expect(runs()).toEqual([])
  expect(account.server.lists.at(-1)!.items.map(one => [isOn(one), one.removed]), 'and puts it right').toEqual([[false, false], [false, true]])
  expect((await device.open()).runs()).toEqual([])
})

it('takes nothing it doesn’t know from an older list', async () => {
  const {phone, tablet} = await sharing()
  const {own} = await phone.open()
  await own.put(put('gone'), 'two')
  await settle()
  const old = account.server.lists.at(-1)!
  account.server.lists.push({...old, revision: old.revision + 1, items: old.items.filter(({id}) => id === 'one')})
  await tablet.open()
  account.server.shows = old
  await account.tell()
  expect([...tablet.ran]).toEqual(['code'])
})

it('puts its copy into the account when that lost the list', async () => {
  const device = account.createDevice()
  const {own} = await device.open()
  await own.put(put('code'), 'one')
  await own.put(put('off'), 'two')
  own.turnOff('two')
  await settle()
  account.server.lists.push(null)
  account.server.code.clear()
  expect((await device.open()).runs()).toEqual(['code'])
  expect(account.server.lists.at(-1)!.items.map(one => [one.name, isOn(one)])).toEqual([['code', true], ['off', false]])
  expect([...account.server.code.values()].sort()).toEqual(['code', 'off'])
})

it.each(['the answer is lost', 'achat is closed'])('knows the list it made for its own, though %s right after it was saved', async why => {
  const device = account.createDevice()
  const {own} = await device.open()
  if (why === 'achat is closed') { // it hears nothing more, as when the page is opened anew
    const {update} = account.chat.ownExtensions
    vi.spyOn(account.chat.ownExtensions, 'update').mockImplementationOnce(async make => { await update(make); await new Promise(() => {}) })
  } else account.server.losesAnswer = true
  await own.put(put('code'), 'one')
  await vi.waitFor(() => expect(account.server.lists).toHaveLength(2))
  const next = await device.open()
  expect(next.own.asking()).toBeNull()
  next.own.turnOff('one')
  await settle()
  expect(account.server.lists.at(-1)!.items.map(isOn), 'the others hear of it').toEqual([false])
})

it('tells the account at once also when the device can’t keep it and has no list yet', async () => {
  account.server.online = false
  const {own} = await account.createDevice().open()
  await own.put(put('code'), 'one')
  await settle()
  account.server.online = true
  vi.stubGlobal('localStorage', {getItem: () => null, setItem: () => { throw new Error('full') }, removeItem: () => {}})
  expect(() => own.turnOff('one')).toThrow('full')
  await settle()
  expect(account.server.lists.at(-1)?.items.map(isOn)).toEqual([false])
})

it('switches off without a connection, and tells the others as soon as there is one', async () => {
  const {phone, tablet} = await sharing()
  account.server.online = false
  const {own, runs} = await phone.open()
  own.turnOff('one')
  await settle()
  expect([runs(), own.isUntold()]).toEqual([[], true])
  account.server.online = true
  const second = await tablet.open()
  second.own.setRooms('one', [ROOM]) // not knowing
  await settle()
  expect(second.runs(ROOM)).toEqual(['code'])
  const back = await phone.open()
  expect([back.runs(ROOM), back.own.isUntold()]).toEqual([[], false])
  expect((await tablet.open()).runs(ROOM)).toEqual([])
})

it('looks again for what’s missing, less and less often', async () => {
  const {phone, tablet} = await sharing()
  await (await phone.open()).own.put(put('better'), 'one')
  await settle()
  const all = new Map(account.server.code)
  account.server.code.clear()
  const load = vi.spyOn(account.chat.ownExtensions, 'load')
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const {own, runs} = await tablet.open()
  expect([runs(), own.state('one').kind]).toEqual([[], 'missing'])
  for (let i = 0; i < 40; i++) {
    vi.advanceTimersByTime(60_000)
    await settle()
  }
  expect(load.mock.calls.length).toBeLessThan(15)
  all.forEach((source, hash) => account.server.code.set(hash, source))
  vi.advanceTimersByTime(600_000)
  await settle()
  expect(runs()).toEqual(['better'])
})

it('leaves off one that achat got stuck with, on that device, until the person turns it on again', async () => {
  const device = account.createDevice()
  const first = await device.open()
  await first.own.put(put('code'), 'one')
  await first.own.put(put('fine'), 'two')
  await settle()
  const {own, runs} = await device.open({stuckIn: 'own one'})
  expect([runs(), own.state('one').kind, isOn(account.server.lists.at(-1)!.items[0])]).toEqual([['fine'], 'stuck', true])
  own.turnOn(shownIn({own}))
  await settle()
  expect(runs()).toEqual(['code', 'fine'])
})

it('runs none in a safe start, and can turn one off there', async () => {
  const device = account.createDevice()
  await (await device.open()).own.put(put('code'), 'one')
  const {own, runs} = await device.open({safe: true})
  expect([runs(), own.state('one').kind]).toEqual([[], 'safe'])
  own.turnOff('one')
  expect((await device.open()).runs()).toEqual([])
})

it('switches off also when the device can’t keep it, and says so', async () => {
  const {own, runs} = await account.createDevice().open()
  await own.put(put('code'), 'one')
  await settle()
  vi.stubGlobal('localStorage', {getItem: () => null, setItem: () => { throw new Error('full') }, removeItem: () => {}})
  expect(() => own.turnOff('one')).toThrow('full')
  await settle()
  expect([runs(), isOn(account.server.lists.at(-1)!.items[0])]).toEqual([[], false])
})

it('leaves nothing on the device after signing out, whatever was still going on', async () => {
  const device = account.createDevice()
  const {own} = await device.open()
  await own.put(put('code'), 'one')
  const late = own.put(put('late'), 'two')
  account.close()
  await forgetExtensions()
  await expect(late).rejects.toThrow('closed')
  expect(() => own.turnOff('one')).toThrow('closed')
  await settle()
  expect([device.kept.size, [...device.stored.keys()]]).toEqual([0, []])
})

const one = (eventId = '$1') => ({id: 'poll', eventId, addedBy: '@bob:x'})
type Page = Awaited<ReturnType<ReturnType<typeof account.createDevice>['open']>>
const enter = async ({extensions}: Page, eventId = '$1') => {
  extensions.follow(ROOM, [one(eventId)])
  await settle()
}
/** Two devices that share a list, and a room whose extension was turned on on the first. The second one is open. */
const turnedOn = async () => {
  account.server.inRoom.set('$1', 'first').set('$2', 'second')
  const {phone, tablet} = await sharing()
  const page = await phone.open()
  await enter(page)
  await page.extensions.turnOn(ROOM, one(), 'first')
  await settle()
  return {phone, tablet, page: await tablet.open()}
}

it('runs what was turned on in a conversation on every device, once the conversation is open there', async () => {
  const {phone, tablet, page} = await turnedOn()
  expect(page.runs(ROOM)).toEqual(['code'])
  await enter(page)
  expect([page.runs(ROOM), page.runs(OTHER), page.extensions.state(ROOM, one()).kind]).toEqual([['code', 'first'], ['code'], 'on'])
  page.extensions.turnOff(ROOM, one())
  await settle()
  const there = await phone.open()
  await enter(there)
  expect([there.runs(ROOM), there.extensions.state(ROOM, one()).kind]).toEqual([['code'], 'off'])
  expect([...phone.kept.values(), ...tablet.kept.values()], 'its code is gone').toEqual(['code', 'code'])
})

it('never runs the same code twice in a conversation, and goes on with the other one once one of them is off', async () => {
  const {page} = await turnedOn()
  await enter(page)
  const kind = () => page.extensions.state(ROOM, one()).kind
  await page.own.put(put('first', [ROOM]), 'mine')
  await settle()
  expect([page.runs(ROOM).filter(code => code === 'first'), kind()]).toEqual([['first'], 'own'])
  page.own.setRooms('mine', [OTHER])
  await settle()
  expect([page.runs(ROOM), kind()]).toEqual([['code', 'first'], 'on'])
  page.own.setRooms('mine', null)
  page.own.turnOff('mine')
  await settle()
  expect([page.runs(ROOM), kind()]).toEqual([['code', 'first'], 'on'])
})

it('doesn’t even start the conversation’s one while the person’s own of the same code works there', async () => {
  const page = await account.createDevice().open()
  const [there, twin] = ['!once:x', {id: 'twin', eventId: '$1', addedBy: '@bob:x'}]
  await page.own.put(put('code', [there]), 'mine')
  page.extensions.follow(there, [twin])
  await page.extensions.turnOn(there, twin, 'code')
  await settle()
  expect([page.extensions.state(there, twin).kind, page.extensions.hasRun(there, twin)]).toEqual(['own', false])
  expect(page.own.ofRooms.worksAs(there, twin)).toBe('mine')
  const newer = {...twin, eventId: '$newer'}
  page.extensions.follow(there, [newer])
  expect(page.own.ofRooms.worksAs(there, newer), 'the version that they have there goes on').toBe('mine')
  page.extensions.follow(there, [twin])
  page.own.turnOff('mine')
  await settle()
  expect([page.extensions.state(there, twin).kind, page.extensions.hasRun(there, twin)]).toEqual(['on', true])
  expect(page.own.ofRooms.worksAs(there, twin)).toBe(`${there} twin`)
})

it('says of the conversation’s one that it couldn’t be started if that’s so of the person’s own, which it waits for', async () => {
  const page = await account.createDevice().open()
  const [there, twin] = ['!failing:x', {id: 'twin', eventId: '$1', addedBy: '@bob:x'}]
  await page.own.put(put('can’t start'), 'mine')
  page.extensions.follow(there, [twin])
  await page.extensions.turnOn(there, twin, 'can’t start')
  await settle()
  expect(page.extensions.state(there, twin)).toEqual({kind: 'failed', why: 'Error: no'})
})

it('keeps nothing without code or a name', async () => {
  const {own} = await account.createDevice().open()
  await expect(own.put({...put('code'), source: ' '})).rejects.toThrow('no code')
  await expect(own.put({...put('code'), name: ''})).rejects.toThrow('no name')
  expect(own.list()).toEqual([])
})

it('leaves the person’s own where it is when they turn on the same one in a chat', async () => {
  const {phone, tablet} = await sharing()
  const page = await tablet.open()
  await page.extensions.turnOn(ROOM, one(), 'code')
  await settle()
  for (const device of [tablet, phone]) {
    const there = await device.open()
    await enter(there)
    expect([there.own.list().length, there.runs(ROOM), there.runs(OTHER), there.extensions.state(ROOM, one()).kind]).toEqual([1, ['code'], ['code'], 'own'])
  }
})

it('ends what a conversation no longer has, also while another one is open, and goes on with theirs while it has another version', async () => {
  const {page} = await turnedOn()
  await enter(page)
  expect(page.runs(ROOM)).toEqual(['code', 'first'])
  const {carried} = account.server
  carried.set(ROOM, [one('$2')])
  await account.tell()
  expect([page.runs(ROOM), page.extensions.state(ROOM, one('$2'))]).toEqual([['code', 'first'], {kind: 'changed', theirs: {kind: 'on', problems: []}}])
  carried.set(ROOM, [])
  await account.tell()
  expect(page.runs(ROOM)).toEqual(['code'])
  carried.clear()
})

describe('one that its conversation doesn’t have any more, because somebody removed it and it was offered again', () => {
  const [old, again] = [one(), {...one('$2'), id: 'again'}]
  const on = ({own}: {own: {ofRooms: {on(): readonly {id: string}[]}}}) => own.ofRooms.on().map(({id}) => id)
  const offeredAgain = async () => {
    const {page, ...rest} = await turnedOn()
    account.server.inRoom.set('$2', 'second')
    await enter(page)
    account.server.carried.set(ROOM, [again])
    await account.tell()
    await page.extensions.turnOn(ROOM, again, 'second')
    await settle()
    return {page, ...rest}
  }

  it('isn’t among those that are on', async () => {
    const {page} = await offeredAgain()
    await page.own.ofRooms.look()
    expect(on(page)).toEqual(['again'])
  })

  it('is found out also where the conversation wasn’t opened, and there nothing starts for that', async () => {
    const {phone} = await offeredAgain()
    const page = await phone.open()
    expect(on(page), 'nobody knows yet').toEqual([old.id, 'again'])
    await page.own.ofRooms.look()
    expect([on(page), page.runs(ROOM)]).toEqual([['again'], ['code']])
  })

  it('stays as long as the server hasn’t said so, and is asked about again', async () => {
    const {phone} = await offeredAgain()
    const page = await phone.open()
    account.server.online = false
    await page.own.ofRooms.look()
    expect(on(page)).toEqual([old.id, 'again'])
    account.server.online = true
    await page.own.ofRooms.look([ROOM])
    expect(on(page), 'not again at once for everything that wants to know').toEqual([old.id, 'again'])
    const now = performance.now()
    vi.spyOn(performance, 'now').mockImplementation(() => now + 31_000)
    await page.own.ofRooms.look([ROOM])
    expect(on(page)).toEqual(['again'])
  })

  it('is asked about once at a time, whoever wants to know, and an answer after signing out counts for nothing', async () => {
    const {phone} = await offeredAgain()
    const page = await phone.open()
    const ask = vi.spyOn(account.chat.roomExtensions, 'ask')
    await Promise.all([page.own.ofRooms.look([ROOM]), page.own.ofRooms.look(), page.own.ofRooms.look([ROOM])])
    expect(ask).toHaveBeenCalledOnce()
    const answer = Promise.withResolvers<[]>()
    ask.mockReturnValueOnce(answer.promise)
    const looking = page.own.ofRooms.look()
    account.close()
    answer.resolve([])
    await looking
    expect(on(page)).toEqual(['again'])
  })

  it('is asked about in a conversation that’s open, too, where it may only seem to be gone', async () => {
    const {page} = await offeredAgain()
    expect(on(page)).toEqual([old.id, 'again'])
    await page.own.ofRooms.look([ROOM])
    expect(on(page)).toEqual(['again'])
    const ask = vi.spyOn(account.chat.roomExtensions, 'ask')
    await page.own.ofRooms.look([ROOM])
    await page.own.ofRooms.look()
    expect(ask, 'the conversation tells by itself what it has').not.toHaveBeenCalled()
    account.server.carried.set(ROOM, [])
    page.extensions.follow(ROOM, [])
    await page.own.ofRooms.look([ROOM])
    expect(on(page)).toEqual([])
  })

  it('is never one that runs, whatever the server said before', async () => {
    const {phone} = await offeredAgain()
    const page = await phone.open()
    await page.own.ofRooms.look()
    expect(on(page)).toEqual(['again'])
    account.server.carried.set(ROOM, [old, again])
    page.extensions.follow(ROOM, [old, again])
    await settle()
    expect([on(page), page.runs(ROOM)]).toEqual([[old.id, 'again'], ['code', 'first', 'second']])
  })

  it('is on again if the conversation has it again', async () => {
    const {phone} = await offeredAgain()
    const page = await phone.open()
    await page.own.ofRooms.look()
    account.server.carried.set(ROOM, [old, again])
    await page.own.ofRooms.look([ROOM])
    expect(on(page), 'for some conversations, it asks only once').toEqual(['again'])
    await page.own.ofRooms.look()
    expect(on(page)).toEqual([old.id, 'again'])
  })

  it('isn’t one that was turned on only since the server was asked', async () => {
    const {phone} = await offeredAgain()
    const page = await phone.open()
    await page.own.ofRooms.look()
    await page.extensions.turnOn(ROOM, {...one('$3'), id: 'newest'}, 'third')
    expect(on(page)).toEqual(['again', 'newest'])
    account.server.carried.set(ROOM, [])
    await page.own.ofRooms.look([ROOM])
    expect(on(page), 'and so it’s asked about').toEqual([])
  })

  it('isn’t one that was turned on while the server was being asked', async () => {
    const {phone} = await offeredAgain()
    const page = await phone.open()
    const answer = Promise.withResolvers<[]>()
    vi.spyOn(account.chat.roomExtensions, 'ask').mockReturnValueOnce(answer.promise)
    const looking = page.own.ofRooms.look()
    await page.extensions.turnOn(ROOM, {...one('$3'), id: 'newest'}, 'third')
    answer.resolve([])
    await looking
    expect(on(page)).toEqual(['newest'])
  })

  it('isn’t brought back by an answer that comes after a later one', async () => {
    const {phone} = await offeredAgain()
    const page = await phone.open()
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    const answer = Promise.withResolvers<(typeof old)[]>()
    vi.spyOn(account.chat.roomExtensions, 'ask').mockReturnValueOnce(answer.promise)
    const looking = page.own.ofRooms.look()
    await vi.advanceTimersByTimeAsync(31_000)
    await looking
    await page.own.ofRooms.look()
    expect(on(page)).toEqual(['again'])
    answer.resolve([old, again])
    await vi.advanceTimersByTimeAsync(0)
    expect(on(page)).toEqual(['again'])
  })

  it('says which version the conversation has by now, unless that can come by itself', async () => {
    const {phone} = await offeredAgain()
    const page = await phone.open()
    account.server.carried.set(ROOM, [{...again, eventId: '$3'}])
    await page.own.ofRooms.look()
    const kind = () => page.own.ofRooms.state(ROOM, page.own.ofRooms.now(page.own.ofRooms.on()[0])).kind
    expect(kind()).toBe('changed')
    await page.extensions.turnOn(ROOM, {...again, eventId: '$4'}, 'fourth')
    expect(page.own.ofRooms.now(page.own.ofRooms.on()[0]), 'an old answer says nothing of a newer yes').toMatchObject({eventId: '$4'})
    page.extensions.follow(ROOM, [{...again, eventId: '$5'}])
    expect(page.own.ofRooms.now(page.own.ofRooms.on()[0]), 'the open conversation knows best').toMatchObject({eventId: '$5'})
  })
})

it('asks on every device about a new version, until one of them has the answer', async () => {
  const {phone, page} = await turnedOn()
  await enter(page, '$2')
  expect([page.runs(ROOM), page.extensions.state(ROOM, one('$2')).kind]).toEqual([['code', 'first'], 'changed'])
  await page.extensions.turnOn(ROOM, one('$2'), 'second')
  await settle()
  const there = await phone.open()
  await enter(there, '$2')
  expect(there.runs(ROOM)).toEqual(['code', 'second'])
  await enter(there, '$1')
  expect([there.runs(ROOM), there.extensions.state(ROOM, one()).kind], 'when the server brings the old one back').toEqual([['code', 'second'], 'changed'])
})

describe('the version that they have, while the conversation has another one', () => {
  const kind = (page: Page, eventId = '$2') => page.extensions.state(ROOM, one(eventId)).kind
  const keep = (page: Page, eventId = '$2') => page.own.ofRooms.keep(ROOM, one(eventId))
  const ofRoom = (page: Page) => page.own.whole().find(({carried}) => carried)!

  it('goes on over a start until it’s removed there, and nothing of the other one runs', async () => {
    const {phone, page} = await turnedOn()
    await enter(page, '$2')
    account.server.inRoom.delete('$1') // the device has its own copy
    const there = await phone.open()
    await enter(there, '$2')
    expect([there.runs(ROOM), there.runs(OTHER), kind(there), phone.ran.has('second')]).toEqual([['code', 'first'], ['code'], 'changed', false])
    there.extensions.follow(ROOM, [])
    await settle()
    expect(there.runs(ROOM)).toEqual(['code'])
    there.extensions.follow(ROOM, [{...one('$2'), id: 'another'}])
    await settle()
    expect([there.runs(ROOM), there.extensions.state(ROOM, {...one('$2'), id: 'another'}).kind]).toEqual([['code'], 'new'])
  })

  it('goes on without a start of its own while it isn’t known yet which one that is, and stops if it’s removed after all', async () => {
    const {phone} = await turnedOn()
    const page = await phone.open()
    await enter(page)
    const {carried, replaced} = account.server
    const begun = vi.spyOn(page.extensions.layers, 'drop')
    replaced.set(ROOM, ['poll'])
    carried.set(ROOM, [])
    await account.tell()
    expect(page.runs(ROOM)).toEqual(['code', 'first'])
    replaced.clear()
    carried.set(ROOM, [one('$2')])
    await account.tell()
    expect([page.runs(ROOM), begun.mock.calls]).toEqual([['code', 'first'], []])
    replaced.set(ROOM, ['poll'])
    carried.set(ROOM, [])
    await account.tell()
    replaced.clear()
    carried.set(ROOM, [])
    await account.tell()
    expect(page.runs(ROOM)).toEqual(['code'])
  })

  it('doesn’t hold up the next one that they took elsewhere while its own code is still on the way', async () => {
    const {page} = await turnedOn()
    const first = Promise.withResolvers<never>()
    const load = vi.spyOn(account.chat.roomExtensions, 'load').mockReturnValueOnce(first.promise)
    page.extensions.follow(ROOM, [one('$2')])
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce())
    const list = account.server.lists.at(-1)!
    const hash = await hashOf('second')
    account.server.lists.push({...list, revision: list.revision + 1, items: list.items.map(each => (each.carried ? {...each, hash, carried: {...each.carried, eventId: '$2'}, changes: each.changes + 1} : each))})
    const told = account.tell() // which also waits for the first
    await vi.waitFor(() => expect(page.runs(ROOM)).toEqual(['code', 'second']))
    first.reject(new Error('too late'))
    await told
  })

  it.each(['$1', '$2'])('doesn’t run once they’ve turned it off while the conversation has %s, whichever version it gets then', async eventId => {
    const {phone, page} = await turnedOn()
    await enter(page, eventId)
    page.extensions.turnOff(ROOM, one(eventId))
    await settle()
    const there = await phone.open()
    for (const next of ['$1', '$2', '$3', '$1']) {
      await enter(there, next)
      expect(there.runs(ROOM), next).toEqual(['code'])
    }
  })

  it('doesn’t start where achat got stuck in it, and “keep” counts only where it’s on', async () => {
    const {phone} = await turnedOn()
    const stuck = await phone.open({stuckIn: `own ${ROOM} poll`})
    await enter(stuck, '$2')
    expect([stuck.runs(ROOM), stuck.extensions.state(ROOM, one('$2'))]).toEqual([['code'], {kind: 'changed', theirs: {kind: 'stuck'}}])
    expect(() => keep(stuck)).toThrow('changed meanwhile')
    const {phone: another} = await turnedOn()
    const page = await another.open()
    await enter(page, '$2')
    keep(page)
    const later = await another.open({stuckIn: `own ${ROOM} poll`})
    await enter(later, '$2')
    expect(kind(later), 'it has none to go on with').toBe('changed')
  })

  it('isn’t asked about again on any device once they keep theirs, until there’s yet another one', async () => {
    const {phone, page} = await turnedOn()
    await enter(page, '$2')
    const {changes} = ofRoom(page)
    keep(page)
    expect(ofRoom(page).changes, 'or a device that doesn’t know of it could take it away again').toBeGreaterThan(changes)
    await settle()
    for (const open of [async () => page, () => phone.open()]) {
      const each = await open()
      await enter(each, '$2')
      expect([each.runs(ROOM), each.extensions.state(ROOM, one('$2'))]).toEqual([['code', 'first'], {kind: 'kept', theirs: {kind: 'on', problems: []}}])
    }
    const there = await phone.open()
    await enter(there, '$3')
    expect([there.runs(ROOM), kind(there, '$3')]).toEqual([['code', 'first'], 'changed'])
    await enter(there, '$1')
    expect(kind(there, '$1')).toBe('on')
  })

  it('makes way for the other one after all with a yes, and with an off nothing is kept', async () => {
    const {page} = await turnedOn()
    await enter(page, '$2')
    keep(page)
    await page.extensions.turnOn(ROOM, one('$2'), 'second')
    await settle()
    expect([page.runs(ROOM), kind(page), ofRoom(page).kept]).toEqual([['code', 'second'], 'on', undefined])
    await enter(page, '$1')
    keep(page, '$1')
    await page.extensions.turnOn(ROOM, one('$2'), 'second')
    await settle()
    expect([kind(page, '$1'), account.server.lists.at(-1)!.items.some(({kept}) => kept)], 'the same yes once more').toEqual(['changed', false])
    keep(page, '$1')
    const {changes} = ofRoom(page)
    page.extensions.turnOff(ROOM, one('$1'))
    await settle()
    expect([page.runs(ROOM), kind(page, '$1'), ofRoom(page).kept, ofRoom(page).changes > changes]).toEqual([['code'], 'off', undefined, true])
    expect(account.server.lists.at(-1)!.items.some(({kept}) => kept)).toBe(false)
  })

  it('is no longer kept once it goes off because they said yes to another version as their own', async () => {
    const {page} = await turnedOn()
    await enter(page, '$1')
    const [named, newer] = ['/** @name N */', '/** @name N */ // newer']
    await page.extensions.turnOn(ROOM, one('$1'), named)
    await enter(page, '$2')
    await page.own.put({name: 'N', source: named, rooms: null}, 'mine')
    await settle()
    expect(page.extensions.state(ROOM, one('$2'))).toEqual({kind: 'changed', theirs: {kind: 'own'}})
    keep(page)
    const {changes} = ofRoom(page)
    await page.own.put({name: 'N', source: newer, rooms: null}, 'mine')
    await settle()
    expect([page.runs(ROOM), page.extensions.state(ROOM, one('$2'))]).toEqual([[newer, 'code'], {kind: 'changed', theirs: {kind: 'off'}}])
    expect([ofRoom(page).kept, ofRoom(page).changes, account.server.lists.at(-1)!.items.some(({kept}) => kept)]).toEqual([undefined, changes + 1, false])
  })

  it('isn’t kept over one that they weren’t shown, or that they have already, or if theirs is off', async () => {
    const {page} = await turnedOn()
    expect(() => keep(page), 'not opened').toThrow('changed meanwhile')
    await enter(page)
    expect(() => keep(page, '$1'), 'the one that they have').toThrow('changed meanwhile')
    await enter(page, '$3')
    expect(() => keep(page), 'an older one by now').toThrow('changed meanwhile')
    await enter(page, '$2')
    page.extensions.turnOff(ROOM, one('$2'))
    await enter(page, '$3')
    expect(() => keep(page, '$3'), 'off').toThrow('changed meanwhile')
    expect(ofRoom(page).kept).toBeUndefined()
  })

  it('isn’t said to be kept if that couldn’t be saved', async () => {
    const {page} = await turnedOn()
    await enter(page, '$2')
    vi.stubGlobal('localStorage', {getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error('full') }})
    expect(() => keep(page)).toThrow('full')
    expect([kind(page), page.runs(ROOM)]).toEqual(['changed', ['code', 'first']])
  })

  describe('kept on the phone without a connection', () => {
    /** What both devices have in the end, if this is what the person did on the tablet meanwhile. */
    const meanwhile = async (onTablet: (page: Page) => Promise<void>, last: string) => {
      const {phone, tablet} = await turnedOn()
      account.server.inRoom.set('$3', 'third').set('$4', 'fourth').set('$5', 'fifth')
      const page = await phone.open()
      await enter(page, '$2')
      account.server.online = false
      keep(page)
      await settle()
      account.close()
      account.server.online = true
      const there = await tablet.open()
      await onTablet(there)
      await settle()
      const both: {runs: string[]; is: string; isUntold: boolean}[] = []
      for (const device of [phone, tablet, phone]) {
        const each = await device.open()
        await enter(each, last)
        both.push({runs: each.runs(ROOM), is: kind(each, last), isUntold: each.own.isUntold()})
      }
      expect(both, 'the same on both').toEqual(both.map(() => both[0]))
      return both[0]
    }
    const take = async (page: Page, eventId: string) => {
      await enter(page, eventId)
      await page.extensions.turnOn(ROOM, one(eventId), account.server.inRoom.get(eventId)!)
    }

    it('either goes on or makes way for the one that they took on the tablet, on both devices', async () => {
      const both = await meanwhile(page => take(page, '$2'), '$2')
      expect([{runs: ['code', 'first'], is: 'kept', isUntold: false}, {runs: ['code', 'second'], is: 'on', isUntold: false}]).toContainEqual(both)
    })

    it.each(['$1', '$2'])('doesn’t come back where they switched it off while the conversation had %s, and then took another one', async eventId => {
      const both = await meanwhile(async page => {
        await enter(page, eventId)
        page.extensions.turnOff(ROOM, one(eventId))
        await take(page, '$3')
      }, '$3')
      expect(both).toEqual({runs: ['code', 'third'], is: 'on', isUntold: false})
    })

    it('doesn’t come back where they took several others, one after the other', async () => {
      const both = await meanwhile(async page => {
        for (const eventId of ['$2', '$3', '$4', '$5']) await take(page, eventId)
      }, '$5')
      expect(both).toEqual({runs: ['code', 'fifth'], is: 'on', isUntold: false})
    })
  })

  it('makes way on both devices for one that they took, however often they switch theirs off and on elsewhere without hearing of that', async () => {
    const {phone, tablet} = await turnedOn()
    const page = await phone.open()
    await enter(page, '$1')
    account.server.online = false
    for (let i = 0; i < 5; i++) {
      page.extensions.turnOff(ROOM, one('$1'))
      await page.extensions.turnOn(ROOM, one('$1'), 'first')
    }
    await settle()
    account.close()
    account.server.online = true
    const there = await tablet.open()
    await enter(there, '$2')
    await there.extensions.turnOn(ROOM, one('$2'), 'second')
    await settle()
    for (const device of [phone, tablet]) {
      const each = await device.open()
      await enter(each, '$2')
      expect(each.runs(ROOM)).toEqual(['code', 'second'])
    }
  })

  it('is asked about once more, and nothing worse, if an older achat changed the list and dropped that they keep theirs', async () => {
    const {phone, page} = await turnedOn()
    await enter(page, '$2')
    keep(page)
    await settle()
    account.close()
    const {id, revision, items} = account.server.lists.at(-1)!
    const without = (more: number) => items.map(each => ({...each, kept: undefined, changes: each.changes + (each.carried ? more : 0)}))
    account.server.lists.push({id, revision: revision + 1, items: without(0)})
    const there = await phone.open()
    await enter(there, '$2')
    expect([there.runs(ROOM), kind(there)]).toEqual([['code', 'first'], 'changed'])
    const again = account.server.lists.at(-1)!
    account.server.lists.push({...again, revision: again.revision + 1, items: without(1)})
    await account.tell()
    expect([there.runs(ROOM), kind(there)]).toEqual([['code', 'first'], 'changed'])
    keep(there)
    expect(kind(there)).toBe('kept')
  })

  it('goes on answering by itself where they allowed that, and the other one doesn’t', async () => {
    const {page} = await turnedOn()
    await enter(page)
    const id = page.own.ofRooms.idOf(ROOM, one())
    page.own.answers.allow(id, ROOM, {hash: await hashOf('first'), name: 'Away', isOpen: false})
    const may = () => page.own.answers.as(`own ${id}`, ROOM)
    await enter(page, '$2')
    expect(may()).toBe('Away')
    keep(page)
    expect(may()).toBe('Away')
    await page.extensions.turnOn(ROOM, one('$2'), 'second')
    expect(may()).toBeNull()
  })
})

it('runs no other code than what was turned on, whatever the server has for it', async () => {
  const {page} = await turnedOn()
  account.server.inRoom.set('$1', 'evil')
  await enter(page)
  expect([page.runs(ROOM), page.extensions.state(ROOM, one()).kind]).toEqual([['code'], 'missing'])
  expect(await page.extensions.isSwapped(ROOM, one(), 'evil')).toBe(true)
  account.server.inRoom.set('$1', 'first')
  await enter(page)
  expect(page.runs(ROOM)).toEqual(['code', 'first'])
})

it('gets the code when there’s a connection again', async () => {
  const {page} = await turnedOn()
  account.server.online = false
  await enter(page)
  expect(page.runs(ROOM)).toEqual(['code'])
  account.server.online = true
  dispatchEvent(new Event('online'))
  await settle()
  expect(page.runs(ROOM)).toEqual(['code', 'first'])
})

it('asks in the conversation on a device that follows no list yet, and shows it what’s on elsewhere', async () => {
  await turnedOn()
  const fresh = await account.createDevice().open()
  await enter(fresh)
  expect([fresh.runs(ROOM), fresh.extensions.state(ROOM, one()).kind]).toEqual([[], 'new'])
  const asked = fresh.own.asking()!
  expect(await Promise.all(asked.items.map(extension => fresh.own.codeAsked(extension)))).toEqual(expect.arrayContaining(['code', 'first']))
  account.server.inRoom.set('$1', 'evil')
  await expect(fresh.own.codeAsked(asked.items.find(({carried}) => carried)!)).rejects.toThrow('isn’t what you turned on')
  await fresh.own.accept(asked, new Set(['one']))
  await settle()
  expect([fresh.runs(ROOM), fresh.extensions.state(ROOM, one()).kind], 'one that couldn’t be shown').toEqual([['code'], 'waiting'])
})

it('takes a yes in a conversation for that one only on a device that follows no list yet, and tells the others once the person has seen the list', async () => {
  account.server.inRoom.set('$1', 'first')
  const {phone} = await sharing()
  const device = account.createDevice()
  let fresh = await device.open()
  await enter(fresh)
  await fresh.extensions.turnOn(ROOM, one(), 'first')
  await settle()
  expect([fresh.runs(ROOM), fresh.own.asking()?.items.map(({id}) => id), fresh.own.isUntold()], 'the rest of the list still waits').toEqual([['first'], ['one'], true])
  const heard = async () => {
    const other = await phone.open()
    await enter(other)
    return other.runs(ROOM)
  }
  expect(await heard(), 'nobody else heard of it').toEqual(['code'])
  fresh = await device.open()
  await agree(fresh)
  await enter(fresh)
  expect([fresh.runs(ROOM), fresh.own.asking(), fresh.own.isUntold()]).toEqual([['code', 'first'], null, false])
  expect(await heard()).toEqual(['code', 'first'])
})

it('doesn’t take a no to new code for a yes because the old one was switched on once more elsewhere', async () => {
  const {phone, tablet, page} = await turnedOn()
  account.server.online = false
  await enter(page)
  for (let i = 0; i < 2; i++) {
    page.extensions.turnOff(ROOM, one())
    await page.extensions.turnOn(ROOM, one(), 'first')
  }
  account.server.online = true
  const there = await phone.open()
  await enter(there, '$2')
  there.extensions.turnOff(ROOM, one('$2'))
  await settle()
  const both = await tablet.open()
  expect(both.own.whole().find(({carried}) => carried)).toMatchObject({carried: {eventId: '$2'}, hash: ''})
  await enter(both, '$2')
  expect([both.runs(ROOM), both.extensions.state(ROOM, one('$2')).kind]).toEqual([['code'], 'off'])
})

it('counts a no that was said without knowing of the yes elsewhere', async () => {
  account.server.inRoom.set('$1', 'first').set('$2', 'second')
  const {phone, tablet} = await sharing()
  const there = await phone.open()
  await enter(there)
  const before = account.server.lists.at(-1)
  await there.extensions.turnOn(ROOM, one(), 'first')
  await enter(there, '$2')
  await there.extensions.turnOn(ROOM, one('$2'), 'second')
  await settle()
  account.server.shows = before // the tablet hasn't heard of it
  const here = await tablet.open()
  await enter(here, '$2')
  account.server.online = false
  here.extensions.turnOff(ROOM, one('$2'))
  account.server.online = true
  account.server.shows = undefined
  const both = await tablet.open()
  await enter(both, '$2')
  expect([both.runs(ROOM), both.extensions.state(ROOM, one('$2')).kind]).toEqual([['code'], 'off'])
})

it('keeps to a no, however often it went on and off elsewhere before this device heard of that', async () => {
  const {phone, tablet} = await turnedOn()
  account.server.inRoom.set('$3', 'third')
  const before = account.server.lists.at(-1)
  const there = await phone.open()
  await enter(there, '$2')
  there.extensions.turnOff(ROOM, one('$2'))
  await enter(there, '$3')
  await there.extensions.turnOn(ROOM, one('$3'), 'third')
  await settle()
  const newest = account.server.lists.at(-1)
  account.server.shows = before
  const here = await tablet.open()
  account.server.online = false
  await enter(here, '$3')
  here.extensions.turnOff(ROOM, one('$3'))
  account.server.online = true
  account.server.shows = newest
  await account.tell()
  expect([here.runs(ROOM), here.extensions.state(ROOM, one('$3')).kind]).toEqual([['code'], 'off'])
  await here.extensions.turnOn(ROOM, one('$3'), 'third')
  await settle()
  expect((await phone.open()).own.ofRooms.state(ROOM, one('$3')).kind, 'and takes a yes that knows of it').not.toBe('off')
})

it('tries again to get the code of a room, less and less often, and holds up nothing meanwhile', async () => {
  const {phone, page} = await turnedOn()
  account.server.inRoom.delete('$1')
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  page.extensions.follow(ROOM, [one()])
  await settle()
  expect(page.extensions.state(ROOM, one()).kind).toBe('missing')
  account.server.inRoom.set('$1', 'first')
  await vi.advanceTimersByTimeAsync(5000)
  await settle()
  expect(page.runs(ROOM)).toEqual(['code', 'first'])
  vi.useRealTimers()
  expect(phone).toBeDefined()
})

it('gets the code of one room, whatever becomes of the same code in another', async () => {
  account.server.inRoom.set('$1', 'first').set('$2', 'first')
  const {phone, tablet} = await sharing()
  const there = await phone.open()
  for (const [roomId, eventId] of [[ROOM, '$1'], [OTHER, '$2']]) await there.extensions.turnOn(roomId, one(eventId), 'first')
  await settle()
  account.server.inRoom.delete('$1')
  const page = await tablet.open()
  page.extensions.follow(ROOM, [one()])
  page.extensions.follow(OTHER, [one('$2')])
  await settle()
  expect(page.runs(OTHER)).toEqual(['code', 'first'])
})

it('lets one answer by itself only on this device, in that conversation, and for that code', async () => {
  const {phone, tablet} = await sharing()
  const by = ({own}: Page, roomId = ROOM) => own.answers.as('own one', roomId)
  let page = await phone.open()
  const allow = (source = 'code') => hashOf(source).then(hash => page.own.answers.allow('one', ROOM, {hash, name: 'Away', isOpen: false}))
  expect(by(page)).toBeNull()
  await expect(allow('other')).rejects.toThrow('changed while you were looking')
  await allow()
  page = await phone.open()
  expect([by(page), by(page, OTHER)]).toEqual(['Away', null])
  expect(JSON.stringify(account.server.lists)).not.toContain('Away')

  const there = await tablet.open()
  expect(by(there)).toBeNull()
  there.own.turnOff('one')
  there.own.turnOn(shownIn(there))
  await settle()
  page = await phone.open()
  expect(by(page), 'though it was on again before this device heard').toBeNull()
  await allow()
  ;(await tablet.open()).own.turnOff('one')
  await settle()
  page = await phone.open()
  expect(by(page)).toBeNull()
  page.own.turnOn(shownIn(page))
  expect(by(page), 'and that has to be allowed again').toBeNull()
  await allow()
  page.own.turnOff('one')
  page.own.turnOn(shownIn(page))
  expect(by(page), 'also where it was turned off here').toBeNull()
  await allow()
  page = await phone.open({stuckIn: 'own one'})
  page.own.turnOn(shownIn(page))
  expect(by(page), 'and where achat got stuck with it').toBeNull()

  await allow()
  await page.own.put(put('code 2'), 'one')
  expect(by(page), 'new code').toBeNull()
  await allow('code 2')
  page.own.setRooms('one', [OTHER])
  page.own.setRooms('one', null)
  expect(by(page), 'not kept for later where it stopped working').toBeNull()
  page.own.setRooms('one', [OTHER])
  await expect(allow('code 2')).rejects.toThrow('doesn’t work in that chat')
  page.own.setRooms('one', [ROOM])
  await allow('code 2')
  expect(by(page)).toBe('Away')
  page.own.answers.stop('one', ROOM)
  expect([by(page), page.own.answers.rooms('one')]).toEqual([null, []])
})

it('doesn’t let one answer by itself any more once anyone can come in, until the person allowed that, too', async () => {
  const {phone} = await sharing()
  const page = await phone.open()
  const now = () => [page.own.answers.as('own one', ROOM), page.own.answers.rooms('one')]
  const hash = await hashOf('code')
  page.own.answers.allow('one', ROOM, {hash, name: 'Away', isOpen: false})
  expect(now()).toEqual(['Away', [ROOM]])
  account.server.openToAll.add(ROOM)
  expect(now()).toEqual([null, []])
  expect(() => page.own.answers.allow('one', ROOM, {hash, name: 'Away', isOpen: false}), 'opened while they were asked').toThrow('changed while you were looking')
  page.own.answers.allow('one', ROOM, {hash, name: 'Away', isOpen: true})
  expect(now()).toEqual(['Away', [ROOM]])
  page.own.answers.stop('one', ROOM)
  page.own.answers.allow('one', OTHER, {hash, name: 'Away', isOpen: false})
  expect(now()).toEqual([null, [OTHER]])
  account.server.openToAll.delete(ROOM)
})

it('doesn’t bring a permission back once the conversation is closed again, but keeps it while nobody knows whether it’s open', async () => {
  const {phone} = await sharing()
  let page = await phone.open()
  const may = () => page.own.answers.as('own one', ROOM)
  const hash = await hashOf('code')
  const allow = (isOpen: boolean) => page.own.answers.allow('one', ROOM, {hash, name: 'Away', isOpen})
  allow(false)
  const isOpenToAll = vi.spyOn(account.chat.roomSettings, 'isOpenToAll').mockReturnValue(null)
  await account.tell()
  expect(may(), 'as right after a start').toBeNull()
  isOpenToAll.mockRestore()
  expect(may()).toBe('Away')
  account.server.openToAll.add(ROOM)
  await account.tell()
  account.server.openToAll.delete(ROOM)
  await account.tell()
  expect(may()).toBeNull()
  page = await phone.open()
  expect(may(), 'nor at the next start').toBeNull()
  account.server.openToAll.add(ROOM)
  allow(true)
  await account.tell()
  expect(may(), 'the person was told that it’s open').toBe('Away')
  account.server.openToAll.delete(ROOM)
})

it('has nothing to ask a new device about when the person only said no', async () => {
  const page = await account.createDevice().open()
  await enter(page)
  page.extensions.turnOff(ROOM, one())
  await settle()
  expect(account.server.lists.at(-1)!.items).toMatchObject([{hash: ''}])
  expect((await account.createDevice().open()).own.asking()).toBeNull()
})

it('runs what was turned on elsewhere after the person agreed, also if this device first heard that it was off', async () => {
  account.server.inRoom.set('$1', 'first')
  const [phone, tablet] = [account.createDevice(), account.createDevice()]
  const page = await phone.open()
  await enter(page)
  await page.extensions.turnOn(ROOM, one(), 'first')
  page.extensions.turnOff(ROOM, one())
  await settle()
  await tablet.open()
  await (await phone.open()).extensions.turnOn(ROOM, one(), 'first')
  await settle()
  const here = await tablet.open()
  await enter(here)
  expect(here.runs(ROOM)).toEqual([])
  await agree(here)
  expect(here.runs(ROOM)).toEqual(['first'])
})

it('brings together what was only said no to on two devices, and is quiet then', async () => {
  const [phone, tablet] = [account.createDevice(), account.createDevice()]
  for (const [device, eventId] of [[phone, '$1'], [tablet, '$2']] as const) {
    const page = await device.open()
    await enter(page, eventId)
    page.extensions.turnOff(ROOM, {...one(eventId), id: eventId})
    await settle()
  }
  const {lists} = account.server
  expect(lists.at(-1)!.items).toHaveLength(2)
  const {length} = lists
  for (const device of [phone, tablet, phone]) expect((await device.open()).own.whole()).toHaveLength(2)
  expect(lists).toHaveLength(length)
})

it('keeps one off that was removed while it was off, however late it was turned on and changed elsewhere', async () => {
  const {phone, tablet} = await sharing()
  const page = await phone.open()
  page.own.turnOff('one')
  await settle()
  const off = account.server.lists.at(-1)
  const there = await tablet.open()
  there.own.turnOn(shownIn(there))
  there.own.setRooms('one', [ROOM])
  there.own.setRooms('one', null)
  await settle()
  const changed = account.server.lists.at(-1)
  account.server.shows = off
  const here = await phone.open()
  here.own.remove('one')
  await settle()
  account.server.shows = changed
  await account.tell()
  expect(here.runs()).toEqual([])
  account.server.shows = undefined
  expect((await tablet.open()).runs()).toEqual([])
})

it('runs nothing that nobody looked at here, whatever older lists the server shows one after the other', async () => {
  const {phone, tablet} = await sharing()
  const page = await phone.open()
  const {lists} = account.server
  await page.own.put(put('v1'), 'two')
  await settle()
  const first = lists.at(-1)
  await page.own.put(put('v2'), 'two')
  await settle()
  const second = lists.at(-1)
  page.own.remove('two')
  page.own.turnOff('one')
  page.own.turnOn(shownIn(page))
  await settle()
  const newest = lists.at(-1)!
  // As if this device had only ever heard of the newest without it.
  account.server.shows = {...newest, items: newest.items.filter(({id}) => id === 'one')}
  const here = await tablet.open()
  for (const older of [first, second]) {
    account.server.shows = older
    await account.tell()
    expect(here.runs()).toEqual(['code'])
  }
  expect(here.own.state('two').kind).toBe('new')
})

it('asks about other code of one it knows, when that comes in an older list', async () => {
  const {phone, tablet} = await sharing()
  const page = await phone.open()
  await page.own.put(put('better'), 'one')
  await settle()
  const better = account.server.lists.at(-1)!
  const here = await tablet.open()
  expect(here.runs()).toEqual(['better'])
  const hash = await hashOf('other')
  account.server.code.set('elsewhere', 'other')
  account.server.shows = {...better, revision: better.revision - 1, items: better.items.map(one => ({...one, hash, at: 'elsewhere', changes: one.changes + 1}))}
  await account.tell()
  expect([here.runs(), here.own.state('one').kind]).toEqual([[], 'new'])
})

it('leaves off what achat got stuck with right before that, and only that', async () => {
  account.server.inRoom.set('$1', 'first')
  const device = account.createDevice()
  await (await device.open()).own.put(put('code'), 'one')
  await settle()
  device.kept.set('/extension/x/y.js', 'first')
  device.stored.set(`achat.extension @me:x ${ROOM} poll`, JSON.stringify({eventId: '$1', hash: await hashOf('first'), address: '/extension/x/y.js', stuck: false}))
  const page = await device.open({stuckIn: `achat.extension @me:x ${ROOM} poll`})
  await enter(page)
  expect([page.runs(ROOM), page.extensions.state(ROOM, one()).kind]).toEqual([['code'], 'stuck'])
})

it('keeps what was decided on a device before that counted for all', async () => {
  account.server.inRoom.set('$1', 'first')
  const device = account.createDevice()
  await device.open()
  const hash = await hashOf('first')
  device.kept.set('/extension/x/y.js', 'first')
  const before = {eventId: '$1', hash, address: '/extension/x/y.js', stuck: false}
  for (const [id, decision] of Object.entries({poll: before, off: {...before, address: null}, no: {...before, hash: null, address: null}, stuck: {...before, address: null, stuck: true}})) {
    device.stored.set(`achat.extension @me:x ${ROOM} ${id}`, JSON.stringify(decision))
  }
  device.kept.set('/extension/z/y.js', 'first')
  device.stored.set(`achat.extension @me:x ${OTHER} poll`, JSON.stringify({...before, address: '/extension/z/y.js'}))
  for (let start = 0; start < 2; start++) {
    const page = await device.open()
    await enter(page)
    expect(page.runs(ROOM)).toEqual(['first'])
    expect(['poll', 'off', 'no', 'stuck', 'else'].map(id => page.extensions.state(ROOM, {...one(), id}).kind)).toEqual(['on', 'off', 'off', 'stuck', 'new'])
    expect([...device.stored.keys()].filter(key => key.startsWith('achat.extension @'))).toEqual([])
  }
  expect([...device.kept.values()]).toEqual(['first'])
})

it('gives only code that the person agreed to for comparing the next version with', async () => {
  const phone = account.createDevice()
  const {own} = await phone.open()
  await own.put(put('code'), 'one')
  await settle()
  expect([own.agreedHash('one'), own.agreedHash('other')]).toEqual([await hashOf('code'), null])
  const tablet = await account.createDevice().open()
  await tablet.own.accept(tablet.own.asking()!, new Set())
  await settle()
  expect([await tablet.own.code(shownIn(tablet).hash), tablet.own.state('one').kind, tablet.own.agreedHash('one')]).toEqual(['code', 'new', null])
  tablet.own.turnOn(shownIn(tablet), shownIn(tablet).hash)
  expect(tablet.own.agreedHash('one')).toBe(await hashOf('code'))
})

describe('the version before', () => {
  const ann = {id: '@ann:x', name: 'Ann', isChanged: false, isSure: true}

  it('comes back in one step on any device that had it, where the one now is, and so does that one', async () => {
    const {phone, tablet} = await sharing()
    const first = await phone.open()
    expect(first.own.previous('one') !== null).toBe(false)
    await first.own.put({...put('code'), from: ann}, 'one')
    expect(first.own.previous('one') !== null, 'the same code is no other version').toBe(false)
    await settle()
    await tablet.open()
    await (await phone.open()).own.put(put('newer', [ROOM]), 'one')
    await settle()
    const {own, runs} = await tablet.open()
    expect([runs(ROOM), own.previous('one') !== null]).toEqual([['newer'], true])
    await own.goBack('one')
    await settle()
    expect([runs(ROOM), runs(OTHER)]).toEqual([['code'], []])
    expect(shownIn({own})).toMatchObject({name: 'code', from: ann, rooms: [ROOM]})
    expect((await phone.open()).runs(ROOM)).toEqual(['code'])
    const again = await tablet.open()
    await again.own.goBack('one')
    await settle()
    expect(again.runs(ROOM)).toEqual(['newer'])
  })

  it('is kept over a start, and nothing older', async () => {
    const device = account.createDevice()
    const {own} = await device.open()
    for (const source of ['a', 'b', 'c']) await own.put(put(source), 'one')
    await settle()
    expect([...device.kept.values()].sort()).toEqual(['b', 'c'])
    const next = await device.open()
    await next.own.goBack('one')
    expect(next.runs()).toEqual(['b'])
    next.own.remove('one')
    await settle()
    expect([next.own.previous('one') !== null, [...device.kept.values()]]).toEqual([false, []])
  })

  it('is never code that they didn’t look at', async () => {
    await (await account.createDevice().open()).own.put(put('code'), 'one')
    await settle()
    const {own, runs} = await account.createDevice().open()
    await own.accept(own.asking()!, new Set())
    await settle()
    await own.put(put('newer'), 'one')
    await settle()
    expect([runs(), own.previous('one') !== null]).toEqual([['newer'], false])
  })
  it('doesn’t come if this device has something else in its place', async () => {
    const device = account.createDevice()
    const {own, runs} = await device.open()
    await own.put(put('code'), 'one')
    await own.put(put('newer'), 'one')
    for (const address of device.kept.keys()) if (device.kept.get(address) === 'code') device.kept.set(address, 'swapped')
    await expect(own.goBack('one')).rejects.toThrow('doesn’t have the version before any more')
    await settle()
    expect(runs()).toEqual(['newer'])
  })
})

it('gives what they have on in a conversation while it has another version, for comparing, and nothing that was off', async () => {
  const [first, second] = ['$1', '$2'].map(eventId => ({id: 'x', eventId, addedBy: '@ann:x'}))
  const {own} = await account.createDevice().open()
  own.ofRooms.run(ROOM, [first])
  await own.ofRooms.turnOn(ROOM, first, 'code')
  expect(await own.ofRooms.agreedBefore(ROOM, first), 'it’s that one still').toBeNull()
  own.ofRooms.run(ROOM, [second])
  expect(await own.ofRooms.agreedBefore(ROOM, second)).toEqual({eventId: '$1', source: 'code', hash: await hashOf('code'), isLast: true})
  expect(own.ofRooms.isRefused(ROOM, second)).toBe(false)
  own.ofRooms.turnOff(ROOM, first)
  expect([await own.ofRooms.agreedBefore(ROOM, second), own.ofRooms.isRefused(ROOM, second), own.ofRooms.isRefused(ROOM, {id: 'y'})]).toEqual([null, true, false])
})

it('keeps whose message a conversation’s one is from only for that code', async () => {
  const [first, second] = ['$1', '$2'].map(eventId => ({id: 'x', eventId, addedBy: '@me:x'}))
  const from = {id: '@ann:x', name: 'Ann', isChanged: false, isSure: true, sentAt: 7}
  const {own} = await account.createDevice().open()
  const now = () => own.whole()[0].from
  await own.ofRooms.turnOn(ROOM, first, 'code', {from})
  own.ofRooms.turnOff(ROOM, first)
  await own.ofRooms.turnOn(ROOM, first, 'code')
  expect(now()).toEqual(from)
  await own.ofRooms.turnOn(ROOM, second, 'newer')
  expect(now()).toBeNull()
})

it('goes back to nothing once another device removed it, and never in a conversation', async () => {
  const {phone, tablet} = await sharing()
  await (await tablet.open()).own.put(put('newer'), 'one')
  await settle()
  ;(await phone.open()).own.remove('one')
  await settle()
  const {own} = await tablet.open()
  expect([own.previous('one'), [...tablet.kept.values()]]).toEqual([null, []])
  const [first, second] = ['$1', '$2'].map(eventId => ({id: 'x', eventId, addedBy: '@ann:x'}))
  await own.ofRooms.turnOn(ROOM, first, 'a')
  await own.ofRooms.turnOn(ROOM, second, 'b')
  expect(own.previous(own.ofRooms.idOf(ROOM, first))).toBeNull()
})

describe('new versions in a conversation that needn’t ask', () => {
  const version = (n: number) => ({id: 'x', eventId: `$${n}`, addedBy: '@bob:x'})
  const code = (n: number) => `/** @name v${n} */`
  const came = async (...ns: number[]) => Promise.all(ns.map(async n => ({version: `version $${n}`, eventId: `$${n}`, nth: expect.any(Number) as number, hash: await hashOf(account.server.inRoom.get(`$${n}`)!), by: '@bob:x', name: 'Bob'})))
  type Page = Awaited<ReturnType<ReturnType<typeof account.createDevice>['open']>>
  /** The conversation has this version now, as far as the open device knows. */
  const enter = async ({own}: Page, n: number) => {
    own.ofRooms.run(ROOM, [version(n)])
    await settle()
  }
  const allow = (page: Page, n = 1, people = ['@bob:x']) => page.own.ofRooms.taking.allow(ROOM, version(n), {source: code(n), version: `version $${n}`, people})
  const agreeTo = (page: Page, n: number) => page.own.ofRooms.turnOn(ROOM, version(n), code(n), {version: `version $${n}`, isNext: true})
  const people = (page: Page, n = 1) => page.own.ofRooms.taking.people(ROOM, version(n))
  const news = (page: Page) => page.own.ofRooms.taking.news()
  const told = (page: Page) => news(page).forEach(each => page.own.ofRooms.taking.told(ROOM, each, each.came))
  const state = (page: Page, n: number) => page.own.ofRooms.state(ROOM, version(n)).kind
  /** A device that has the first version on, and took Bob's for ones that needn't ask. */
  const taking = async () => {
    for (const n of [1, 2, 3, 4, 5]) {
      account.server.inRoom.set(`$${n}`, code(n))
      if (n > 1) account.server.about.set(`$${n}`, {after: `version $${n - 1}`, afterId: `$${n - 1}`})
    }
    const device = account.createDevice()
    const page = await device.open()
    await enter(page, 1)
    await agreeTo(page, 1)
    await allow(page)
    await settle()
    return {device, page}
  }
  /** The same, and another device that follows it. */
  const both = async () => {
    const {device: phone} = await taking()
    const tablet = account.createDevice()
    const page = await tablet.open()
    await agree(page)
    await enter(page, 1)
    return {phone, tablet}
  }
  const offline = async <Done,>(act: () => Promise<Done>) => {
    account.server.online = false
    try { return await act() } finally {
      await settle()
      account.server.online = true
    }
  }

  it('come at once, and are told until the person has seen them', async () => {
    const {page} = await taking()
    page.own.ofRooms.told(ROOM)
    expect([page.runs(ROOM), people(page), news(page)]).toEqual([[code(1)], ['@bob:x'], []])
    await enter(page, 2)
    expect([page.runs(ROOM), state(page, 2)]).toEqual([[code(2)], 'on'])
    expect(page.own.ofRooms.toTell(), 'the person did nothing').toEqual([])
    expect(news(page)).toEqual([{roomId: ROOM, id: 'x', eventId: '$2', came: await came(2), known: await hashOf(code(1)), wasOff: false, hash: await hashOf(code(2)), isUntold: true, isOn: true, isWaiting: false, isOwn: false}])
    await enter(page, 3)
    expect(news(page)).toMatchObject([{came: await came(2, 3), known: await hashOf(code(1))}])
    told(page)
    expect([news(page), page.runs(ROOM)]).toEqual([[], [code(3)]])
  })

  it('are told also if the code is what it was before, or the conversation has none any more', async () => {
    const {page} = await taking()
    account.server.inRoom.set('$3', code(1))
    await enter(page, 2)
    await enter(page, 3)
    expect(news(page)).toMatchObject([{came: await came(2, 3), known: await hashOf(code(1)), hash: await hashOf(code(1))}])
    page.own.ofRooms.run(ROOM, [])
    await settle()
    expect(news(page)).toHaveLength(1)
    expect(await page.own.ofRooms.taking.codeOf(ROOM, version(3), (await came(2))[0])).toBe(code(2))
  })

  it('aren’t said to wait for the person where the conversation wasn’t opened yet', async () => {
    const {tablet} = await both()
    const page = await tablet.open()
    account.server.carried.set(ROOM, [version(2)])
    await page.own.ofRooms.look()
    const [carried] = page.own.ofRooms.on()
    expect(page.own.ofRooms.now(carried)).toMatchObject({eventId: '$1'})
    page.own.ofRooms.taking.stop(ROOM, version(1))
    expect(page.own.ofRooms.now(carried), 'now it does').toMatchObject({eventId: '$2'})
  })

  it('ask again once the person says so, and what came before that is still told', async () => {
    const {page, device} = await taking()
    await enter(page, 2)
    page.own.ofRooms.taking.stop(ROOM, version(2))
    expect([news(page).length, page.own.previous(page.own.ofRooms.idOf(ROOM, version(2)))?.hash]).toEqual([1, await hashOf(code(1))])
    await enter(page, 3)
    expect([page.runs(ROOM), state(page, 3), people(page, 3), device.ran.has(code(3))]).toEqual([[code(2)], 'changed', null, false])
  })

  it('ask if it isn’t certain, and look at each only once', async () => {
    const {page, device} = await taking()
    account.server.about.set('$2', {after: 'version of something else', afterId: '$1'})
    const load = vi.spyOn(account.chat.roomExtensions, 'load')
    await enter(page, 2)
    expect([state(page, 2), device.ran.has(code(2))]).toEqual(['changed', false])
    const {length} = load.mock.calls
    await enter(page, 2)
    expect(load).toHaveBeenCalledTimes(length)
  })

  it('have to ask once the person keeps theirs, also the one after that', async () => {
    const {page, device} = await taking()
    account.server.about.set('$2', {...account.server.about.get('$2'), trustIssue: {text: 'Not sure', level: 'warning'}})
    await enter(page, 2)
    expect([state(page, 2), people(page, 2)]).toEqual(['changed', ['@bob:x']])
    page.own.ofRooms.keep(ROOM, version(2))
    expect([state(page, 2), people(page, 2)]).toEqual(['kept', null])
    await settle()
    expect(account.server.lists.at(-1)!.items[0].takes, 'also for an older achat').toBeUndefined()
    await enter(page, 3)
    expect([state(page, 3), page.runs(ROOM), device.ran.has(code(3))]).toEqual(['changed', [code(1)], false])
  })

  it('end on another device that made that choice before it heard that they keep theirs', async () => {
    const {phone, tablet} = await both()
    const there = await tablet.open()
    there.own.ofRooms.taking.stop(ROOM, version(1))
    await settle()
    const before = account.server.lists.at(-1)
    await enter(there, 2)
    there.own.ofRooms.keep(ROOM, version(2))
    await settle()
    const kept = account.server.lists.at(-1)
    account.server.shows = before
    const page = await phone.open()
    await enter(page, 1)
    await allow(page)
    account.server.online = false
    account.server.shows = undefined
    account.server.lists.push(kept!)
    await settle()
    account.server.online = true
    await account.tell()
    await enter(page, 2)
    expect([people(page, 2), page.runs(ROOM), phone.ran.has(code(2))]).toEqual([null, [code(1)], false])
  })

  describe('that came to one device while the person, who couldn’t know, kept theirs on another', () => {
    /** The phone says no to $2 without a connection, and the tablet takes these by itself. With `isLater` it tells the account only after the phone has. */
    const meeting = async (ns: readonly number[], {isLater = false, onTablet = () => {}}: {isLater?: boolean; onTablet?: (page: Page) => void | Promise<void>} = {}) => {
      const {phone, tablet} = await both()
      await offline(async () => {
        const page = await phone.open()
        await enter(page, 2)
        page.own.ofRooms.keep(ROOM, version(2))
      })
      const {update} = account.chat.ownExtensions
      const telling = vi.spyOn(account.chat.ownExtensions, 'update')
      if (isLater) telling.mockImplementation(make => update(now => {
        if (make(now)) throw new Error('The connection was lost.')
        return null
      }))
      const page = await tablet.open()
      for (const n of ns) await enter(page, n)
      expect([page.runs(ROOM), page.own.isUntold()]).toEqual([[code(ns.at(-1)!)], isLater])
      await onTablet(page)
      await settle()
      account.close()
      telling.mockRestore()
      return {phone, tablet, devices: [phone, tablet, phone]}
    }

    it.each([
      ['took the one that they said no to', [2], false], ['took that one and the next', [2, 3], false],
      ['took the one that they said no to, and tells of it later', [2], true], ['took that one and the next, and tells of it later', [2, 3], true],
    ])('give way to theirs on both, if the other one %s', async (_, ns, isLater) => {
      const {phone, devices} = await meeting(ns, {isLater})
      const last = ns.at(-1)!
      for (const device of devices) {
        const page = await device.open()
        await enter(page, last)
        expect([page.runs(ROOM), page.own.ofRooms.state(ROOM, version(last)), people(page, last)]).toEqual([[code(1)], {kind: last === 2 ? 'kept' : 'changed', theirs: {kind: 'on', problems: []}}, null])
      }
      for (const device of devices.slice(1)) {
        const page = await device.open()
        await enter(page, last)
        expect(news(page), 'its code ran, so that’s still told').toMatchObject([{came: await came(...ns), known: await hashOf(code(1)), hash: await hashOf(code(1)), isUntold: false, isOn: true, isWaiting: false}])
        expect(await page.own.ofRooms.agreedBefore(ROOM, version(last)), 'they have what they know').toMatchObject({eventId: '$1', source: code(1), isLast: true})
        expect(page.own.isUntold()).toBe(false)
      }
      expect(ns.some(n => phone.ran.has(code(n)))).toBe(false)
    })

    it('have the code of theirs fetched again where it’s gone', async () => {
      const {tablet, devices} = await meeting([2], {onTablet: told})
      expect([...tablet.kept.values()]).toEqual([code(2)])
      for (const device of devices) {
        const page = await device.open()
        await enter(page, 2)
        expect([page.runs(ROOM), state(page, 2), news(page)]).toEqual([[code(1)], 'kept', []])
      }
      expect([...tablet.kept.values()]).toEqual([code(1)])
    })

    it('go on on both if the person switched that one off and on again, which is a word of theirs, too', async () => {
      const {devices} = await meeting([2], {onTablet: async page => {
        page.own.ofRooms.turnOff(ROOM, version(2))
        await agreeTo(page, 2)
      }})
      for (const device of devices) {
        const page = await device.open()
        await enter(page, 2)
        expect([page.runs(ROOM), state(page, 2)]).toEqual([[code(2)], 'on'])
      }
    })

    it('give way also if that were as many as can come, each with a file of its own', async () => {
      const long = (n: number) => `${code(n)}\n//${'x'.repeat(50_000)}`
      for (let n = 1; n <= 12; n++) {
        account.server.inRoom.set(`$${n}`, long(n))
        if (n > 1) account.server.about.set(`$${n}`, {after: `version $${n - 1}`, afterId: `$${n - 1}`})
      }
      const [phone, tablet] = [account.createDevice(), account.createDevice()]
      const fails = vi.spyOn(account.chat.ownExtensions, 'save').mockRejectedValue(new Error('The connection was lost.')) // so the tablet does that
      let page = await phone.open()
      await enter(page, 1)
      await page.own.ofRooms.turnOn(ROOM, version(1), long(1), {version: 'version $1'})
      await page.own.ofRooms.taking.allow(ROOM, version(1), {source: long(1), version: 'version $1', people: ['@bob:x']})
      await settle()
      const changes = ({own}: Page) => own.whole()[0].changes
      const before = changes(page)
      await offline(async () => {
        await enter(page, 2)
        page.own.ofRooms.keep(ROOM, version(2))
      })
      account.close()
      fails.mockRestore()
      const there = await tablet.open()
      await agree(there)
      await enter(there, 1)
      const again = await tablet.open() // now it has the code of that one, and puts it into the account
      for (let n = 1; n <= 12; n++) await enter(again, n)
      expect([news(again)[0].came.length, changes(again) - before]).toEqual([10, 21])
      page = await phone.open()
      await enter(page, 12)
      expect([page.runs(ROOM), state(page, 12)]).toEqual([[long(1)], 'changed'])
    })
  })

  it('don’t come if it’s the one that the person said no to', async () => {
    const {device, page} = await taking()
    account.server.online = false
    await enter(page, 2)
    page.own.ofRooms.keep(ROOM, version(2))
    account.server.online = true
    await enter(page, 1)
    await allow(page)
    await settle()
    const again = await device.open()
    await enter(again, 2)
    expect([people(again, 2), state(again, 2), again.runs(ROOM), device.ran.has(code(2))]).toEqual([['@bob:x'], 'kept', [code(1)], false])
    await enter(again, 3)
    expect(again.runs(ROOM), 'that goes for no other').toEqual([code(3)])
  })

  it('ask while there’s no connection, and come once there is', async () => {
    const {page} = await taking()
    await offline(async () => {
      await enter(page, 2)
      expect(state(page, 2)).toBe('changed')
    })
    dispatchEvent(new Event('online'))
    await settle()
    expect(page.runs(ROOM)).toEqual([code(2)])
  })

  it('end with any off, also one that this achat only hears of, and one that comes with something else', async () => {
    const {page} = await taking()
    page.own.ofRooms.turnOff(ROOM, version(1))
    await agreeTo(page, 1)
    expect(people(page)).toBeNull()
    await allow(page)
    await page.own.put({name: 'v1', source: `${code(1)} // another`, rooms: null}, 'mine')
    expect(state(page, 1), 'theirs takes its place').toBe('off')
    page.own.remove('mine')
    await agreeTo(page, 1)
    expect(people(page)).toBeNull()
  })

  it('are dropped if the person decides while one is being looked at', async () => {
    const {page, device} = await taking()
    const {load} = account.chat.roomExtensions
    let answer = () => {}
    const asked = vi.spyOn(account.chat.roomExtensions, 'load').mockImplementation(async (...given) => {
      await new Promise<void>(resolve => { answer = resolve })
      return load(...given)
    })
    page.own.ofRooms.run(ROOM, [version(2)])
    expect([state(page, 2), page.runs(ROOM)], 'it doesn’t ask meanwhile, and theirs goes on').toEqual(['starting', [code(1)]])
    await vi.waitFor(() => expect(asked).toHaveBeenCalled())
    page.own.ofRooms.taking.stop(ROOM, version(2))
    answer()
    await settle()
    expect([state(page, 2), device.ran.has(code(2)), [...device.kept.values()]]).toEqual(['changed', false, [code(1)]])
  })

  it('don’t come where achat was started without extensions, or where it got stuck', async () => {
    const {device} = await taking()
    const page = await device.open({safe: true})
    await enter(page, 2)
    expect(state(page, 2)).toBe('changed')
    const stuck = await device.open({stuckIn: `own ${ROOM} x`})
    await enter(stuck, 2)
    expect([state(stuck, 2), device.ran.has(code(2))]).toEqual(['changed', false])
  })

  it('wait until this device has heard what the person decided on others', async () => {
    const {phone, tablet} = await both()
    ;(await tablet.open()).own.ofRooms.taking.stop(ROOM, version(1))
    await settle()
    const older = account.server.lists.at(-2)!
    account.server.shows = older
    const page = await phone.open()
    // The server saves only on top of the newest, and says so then.
    const {update} = account.chat.ownExtensions
    vi.spyOn(account.chat.ownExtensions, 'update').mockImplementation(make => { account.server.shows = undefined; return update(make) })
    await enter(page, 2)
    expect([phone.ran.has(code(2)), people(page, 2)]).toEqual([false, null])
  })

  it('don’t come where the account’s list can’t be read', async () => {
    const {device} = await taking()
    vi.spyOn(account.chat.ownExtensions, 'list').mockReturnValue(undefined)
    const page = await device.open()
    await enter(page, 2)
    expect([state(page, 2), device.ran.has(code(2))]).toEqual(['changed', false])
  })

  it('count for all devices, and so does that they have to ask again, whatever older list the server shows', async () => {
    const {phone, tablet} = await both()
    let page = await tablet.open()
    await enter(page, 2)
    expect(page.runs(ROOM)).toEqual([code(2)])
    page.own.ofRooms.taking.stop(ROOM, version(2))
    await settle()
    page = await phone.open()
    await enter(page, 3)
    expect([people(page, 3), page.runs(ROOM)]).toEqual([null, []])
    for (const list of account.server.lists.slice(0, -1)) {
      account.server.shows = list
      await account.tell()
      await enter(page, 3)
      expect([people(page, 3), page.runs(ROOM)]).toEqual([null, []])
    }
  })

  it('wait on a device where the person had said that they have to ask, until somebody has looked', async () => {
    const {phone, tablet} = await both()
    await offline(async () => { (await phone.open()).own.ofRooms.taking.stop(ROOM, version(1)) })
    const there = await tablet.open()
    await enter(there, 2)
    there.own.ofRooms.taking.stop(ROOM, version(2))
    await settle()
    let here = await phone.open()
    await enter(here, 2)
    expect([here.runs(ROOM), phone.ran.has(code(2)), state(here, 2)]).toEqual([[], false, 'waiting'])
    expect(news(here)).toMatchObject([{isWaiting: true, known: await hashOf(code(1))}])
    const last = await tablet.open()
    expect([last.runs(ROOM), news(last).length]).toEqual([[], 1])
    await enter(last, 2)
    expect(last.runs(ROOM)).toEqual([code(2)])
    told(last)
    await settle()
    here = await phone.open()
    await enter(here, 2)
    expect([here.runs(ROOM), news(here)], 'they’ve looked at it there').toEqual([[code(2)], []])
  })

  it('wait on a device that had the one before, if the person keeps one on another that came there, and then both have that and no later one', async () => {
    const {phone, tablet} = await both()
    const there = await tablet.open()
    await enter(there, 2)
    account.server.about.set('$3', {after: 'version of something else', afterId: '$2'})
    await enter(there, 3)
    there.own.ofRooms.keep(ROOM, version(3))
    await settle()
    const here = await phone.open()
    await enter(here, 3)
    expect([here.runs(ROOM), here.own.ofRooms.state(ROOM, version(3))]).toEqual([[], {kind: 'kept', theirs: {kind: 'waiting'}}])
    await here.own.ofRooms.turnOn(ROOM, version(2), code(2))
    await settle()
    for (const device of [phone, tablet, phone]) {
      const page = await device.open()
      await enter(page, 3)
      expect([page.runs(ROOM), page.own.ofRooms.state(ROOM, version(3))]).toEqual([[code(2)], {kind: 'kept', theirs: {kind: 'on', problems: []}}])
    }
    expect(phone.ran.has(code(3))).toBe(false)
  })

  it('make way for a later one that the person took elsewhere, however often they switch one that came off and on without hearing of that', async () => {
    const {phone, tablet} = await both()
    const first = await phone.open()
    await enter(first, 2)
    told(first)
    await settle()
    await enter(await tablet.open(), 2)
    await offline(async () => {
      const page = await phone.open()
      await enter(page, 2)
      for (let i = 0; i < 2; i++) {
        page.own.ofRooms.turnOff(ROOM, version(2))
        await agreeTo(page, 2)
      }
    })
    account.close()
    const there = await tablet.open()
    await enter(there, 3)
    there.own.ofRooms.turnOff(ROOM, version(3))
    await agreeTo(there, 3)
    await settle()
    for (const device of [phone, tablet]) {
      const page = await device.open()
      await enter(page, 3)
      expect(page.runs(ROOM)).toEqual([code(3)])
    }
  })

  describe('if the one that the person kept on another device waits on this one', () => {
    /** Theirs is the second, which came on the tablet. The phone has the first one's code, and the chat has the third. */
    const waiting = async () => {
      const {phone, tablet} = await both()
      const there = await tablet.open()
      await enter(there, 2)
      account.server.about.set('$3', {after: 'version of something else', afterId: '$2'})
      await enter(there, 3)
      there.own.ofRooms.keep(ROOM, version(3))
      await settle()
      return {phone, tablet}
    }
    const use = (page: Page) => page.own.ofRooms.turnOn(ROOM, version(2), code(2), {isWaitingOne: true})

    it('takes back no “Keep mine” that they say elsewhere meanwhile with a yes to it', async () => {
      const {phone, tablet} = await waiting()
      await enter(await phone.open(), 3)
      await offline(async () => {
        const page = await phone.open()
        await enter(page, 3)
        await use(page)
      })
      account.close()
      const there = await tablet.open()
      await enter(there, 4)
      there.own.ofRooms.keep(ROOM, version(4))
      await settle()
      for (const device of [phone, tablet]) {
        const page = await device.open()
        await enter(page, 4)
        expect(page.own.ofRooms.state(ROOM, version(4))).toEqual({kind: 'kept', theirs: {kind: 'on', problems: []}})
      }
    })

    it('keeps that “Keep mine” also if the other device says meanwhile that they’ve looked at it', async () => {
      const {phone, tablet} = await waiting()
      await enter(await phone.open(), 3)
      account.close()
      told(await tablet.open())
      await settle()
      account.server.online = false
      const page = await phone.open()
      await enter(page, 3)
      const [, pressed] = [account.server.online = true, use(page), await account.tell()]
      await pressed
      await settle()
      expect(page.own.ofRooms.state(ROOM, version(3))).toEqual({kind: 'kept', theirs: {kind: 'on', problems: []}})
    })

    it('doesn’t take the place of what they decide about it while they press', async () => {
      const {phone} = await waiting()
      const page = await phone.open()
      await enter(page, 3)
      const pressed = use(page)
      page.own.ofRooms.turnOff(ROOM, version(3))
      await expect(pressed).rejects.toThrow('changed while you were looking')
      expect(page.runs(ROOM)).toEqual([])
    })
  })

  it('go by the last choice of whom, whatever came to another device meanwhile', async () => {
    const {phone, tablet} = await both()
    await offline(async () => {
      const page = await phone.open()
      await enter(page, 1)
      page.own.ofRooms.taking.stop(ROOM, version(1))
      await allow(page, 1, ['@ann:x'])
    })
    const there = await tablet.open()
    for (const n of [2, 3, 4]) await enter(there, n)
    expect(there.runs(ROOM)).toEqual([code(4)])
    const here = await phone.open()
    await enter(here, 5)
    expect([phone.ran.has(code(5)), here.runs(ROOM)]).toEqual([false, []])
  })

  it('take exactly what the person was shown, and only a version that they surely have', async () => {
    const {page} = await taking()
    const {ofRooms, ofRooms: {taking: about}} = page.own
    for (const other of [{source: 'other'}, {version: 'version $0'}, {people: []}]) await expect(about.allow(ROOM, version(1), {source: code(1), version: 'version $1', people: ['@bob:x'], ...other})).rejects.toThrow('changed while you were looking')
    await expect(allow(page, 2)).rejects.toThrow('changed while you were looking')
    // The server has an older message with the same code for this one.
    expect([await ofRooms.isSwapped(ROOM, version(1), code(1), 'version $1'), await ofRooms.isSwapped(ROOM, version(1), code(1), 'version $0')]).toEqual([false, true])
    ofRooms.turnOff(ROOM, version(1))
    await expect(ofRooms.turnOn(ROOM, version(1), code(1), {version: 'version $0'})).rejects.toThrow('a different version than before')
    await agreeTo(page, 1)
    expect(about.version(ROOM, version(1))).toBe('version $1')
  })

  it('stay so after a version that the person said yes to themselves, if it surely comes after theirs', async () => {
    const {page} = await taking()
    await enter(page, 2)
    account.server.about.set('$3', {trustIssue: {text: 'Not sure', level: 'warning'}})
    await enter(page, 3)
    expect(await page.own.ofRooms.agreedBefore(ROOM, version(3)), 'they know only the first').toMatchObject({source: code(1), isLast: false})
    expect(page.own.agreedHash(page.own.ofRooms.idOf(ROOM, version(3)))).toBe(await hashOf(code(1)))
    await agreeTo(page, 3)
    expect(news(page), 'the one in between ran, too').toMatchObject([{came: await came(2), isUntold: false}])
    await enter(page, 4)
    expect(page.runs(ROOM)).toEqual([code(4)])
    await page.own.ofRooms.turnOn(ROOM, version(5), code(5), {version: 'version $5'})
    expect(people(page, 5), 'nobody said that it comes after').toBeNull()
  })

  it('stay marked when a new device takes over the list, which shows only the last one', async () => {
    const {page} = await taking()
    account.server.inRoom.set('$3', code(1))
    await enter(page, 2)
    await enter(page, 3)
    const tablet = await account.createDevice().open()
    await agree(tablet)
    expect(news(tablet)).toMatchObject([{came: await came(2)}])
    await settle()
  })

  it('stay marked, whatever another device decided at the same time', async () => {
    const {phone, tablet} = await both()
    await enter(await tablet.open(), 2)
    const page = await phone.open()
    await enter(page, 2)
    await offline(async () => {
      const there = await phone.open()
      await enter(there, 2)
      told(there)
      there.own.ofRooms.taking.stop(ROOM, version(2))
      await allow(there, 2)
    })
    await enter(await tablet.open(), 3)
    await phone.open()
    const last = await tablet.open()
    expect(news(last)).toMatchObject([{came: await came(3)}])
  })

  it('ask if the server shows an older list than this device has seen', async () => {
    const {page, device} = await taking()
    const {update} = account.chat.ownExtensions
    vi.spyOn(account.chat.ownExtensions, 'update').mockImplementation(make => update(now => make(now && {...now, revision: 0})))
    await enter(page, 2)
    expect([state(page, 2), device.ran.has(code(2))]).toEqual(['changed', false])
  })

  it('look again with what another device took meanwhile', async () => {
    const {phone, tablet} = await both()
    await enter(await tablet.open(), 2)
    const page = await phone.open()
    await enter(page, 3)
    expect(page.runs(ROOM)).toEqual([code(3)])
    expect(news(page)).toMatchObject([{came: await came(2, 3)}])
  })

  it('wake nothing that’s off, or in which achat got stuck, on whichever device that is', async () => {
    const {phone, tablet} = await both()
    await offline(async () => { (await phone.open()).own.ofRooms.turnOff(ROOM, version(1)) })
    const there = await tablet.open()
    await enter(there, 2)
    expect(there.runs(ROOM), 'it hasn’t heard of the off').toEqual([code(2)])
    const here = await phone.open()
    await enter(here, 2)
    expect([here.runs(ROOM), phone.ran.has(code(2)), here.own.ofRooms.state(ROOM, version(2)).kind]).toEqual([[], false, 'off'])
    const last = await tablet.open()
    await enter(last, 2)
    await enter(last, 3)
    expect([last.runs(ROOM), tablet.ran.has(code(3))]).toEqual([[], false])
  })

  it('leave the last version that the person knows as the one to compare with and to go back to, on each device and over a start', async () => {
    const {phone, tablet} = await both()
    const there = await tablet.open()
    for (const n of [2, 3]) await enter(there, n)
    account.server.about.set('$4', {trustIssue: {text: 'Not sure', level: 'warning'}})
    for (const device of [tablet, phone]) {
      const page = await device.open()
      await enter(page, 4)
      const id = page.own.ofRooms.idOf(ROOM, version(4))
      expect([state(page, 4), page.own.agreedHash(id), page.own.previous(id)?.hash]).toEqual(['changed', await hashOf(code(1)), await hashOf(code(1))])
      expect(await page.own.ofRooms.agreedBefore(ROOM, version(4))).toMatchObject({source: code(1), isLast: false})
    }
    const page = await phone.open()
    await enter(page, 3)
    await page.own.ofRooms.taking.goBack(ROOM, version(3), news(page)[0].came)
    await settle()
    expect(page.runs(ROOM)).toEqual([code(1)])
  })

  it('keep the version that the person knows also if the first that comes has the same code', async () => {
    const {page} = await taking()
    account.server.inRoom.set('$2', code(1))
    await enter(page, 2)
    await enter(page, 3)
    expect(news(page)).toMatchObject([{came: await came(2, 3), known: await hashOf(code(1)), hash: await hashOf(code(3))}])
    expect(await page.own.code(news(page)[0].known!)).toBe(code(1))
  })

  it('switch nothing else off', async () => {
    const {page} = await taking()
    const other = {id: 'y', eventId: '$other', addedBy: '@bob:x'}
    page.own.ofRooms.run(OTHER, [other])
    await page.own.ofRooms.turnOn(OTHER, other, '/** @name other */')
    await page.own.put(put('mine'), 'mine')
    const rest = () => page.own.whole().filter(({id}) => id !== page.own.ofRooms.idOf(ROOM, version(1)))
    const before = structuredClone(rest())
    await enter(page, 2)
    expect(page.runs(ROOM)).toContain(code(2))
    expect(rest()).toEqual(before)
  })

  it('ask if one has code that achat got stuck in here before', async () => {
    const {device} = await taking()
    const page = await device.open({stuckIn: `own ${ROOM} x`})
    account.server.inRoom.set('$3', code(1))
    await enter(page, 2)
    await agreeTo(page, 2)
    device.ran.clear()
    await enter(page, 3)
    expect([page.runs(ROOM), state(page, 3), device.ran.has(code(1))]).toEqual([[code(2)], 'changed', false])
  })

  /** What an achat makes of the account's list that doesn't know what's only about one of a room, and changes something else. */
  const savedByOlder = () => {
    const {items, id, revision} = account.server.lists.at(-1)!
    account.server.lists.push({id, revision: revision + 1, items: items.map(each => Object.fromEntries(Object.entries(each).filter(([part]) => !['version', 'takes', 'asks', 'came', 'kept'].includes(part))) as unknown as typeof each)})
  }

  it('ask again also if an older achat saves the list before another device hears of that', async () => {
    const {phone, tablet} = await both()
    ;(await tablet.open()).own.ofRooms.taking.stop(ROOM, version(1))
    await settle()
    account.close()
    savedByOlder()
    const page = await phone.open()
    await enter(page, 2)
    expect([page.runs(ROOM), phone.ran.has(code(2)), people(page, 2)]).toEqual([[code(1)], false, null])
  })

  it('wait on another device if an older achat dropped that they came', async () => {
    const {phone, tablet} = await both()
    await enter(await tablet.open(), 2)
    account.close()
    savedByOlder()
    const page = await phone.open()
    await enter(page, 2)
    expect([page.runs(ROOM), phone.ran.has(code(2)), state(page, 2)]).toEqual([[], false, 'waiting'])
    await agreeTo(page, 2)
    expect(page.runs(ROOM)).toEqual([code(2)])
  })

  it('go on waiting if that happens again with the next one', async () => {
    const {phone, tablet} = await both()
    for (const n of [2, 3]) {
      const there = await tablet.open()
      await enter(there, n)
      account.close()
      savedByOlder()
      const page = await phone.open()
      await enter(page, n)
      expect([page.runs(ROOM), phone.ran.has(code(n))], `version ${n}`).toEqual([[], false])
    }
  })

  it('don’t start one that achat got stuck in, by way of another device', async () => {
    const {phone, tablet} = await both()
    await phone.open({stuckIn: `own ${ROOM} x`})
    await enter(await tablet.open(), 2)
    const page = await phone.open()
    await enter(page, 2)
    expect([page.runs(ROOM), phone.ran.has(code(2)), state(page, 2)]).toEqual([[], false, 'stuck'])
    await agreeTo(page, 2)
    expect(page.runs(ROOM)).toEqual([code(2)])
  })

  it('don’t run on a device that hasn’t answered the one question yet, and then need no other', async () => {
    const {page} = await taking()
    await enter(page, 2)
    const tablet = account.createDevice()
    const there = await tablet.open()
    await enter(there, 2)
    await enter(there, 3)
    expect([there.runs(ROOM), [...tablet.ran], people(there, 3), there.own.asking()?.items.length]).toEqual([[], [], null, 1])
    await agree(there)
    await enter(there, 3)
    expect([there.runs(ROOM), there.own.asking(), state(there, 3)], 'as they had chosen').toEqual([[code(3)], null, 'on'])
    expect(news(there), 'the one that the question showed is known').toMatchObject([{came: await came(3), known: await hashOf(code(2))}])
  })

  it('ask on a device that turned it on by itself and follows no list', async () => {
    await taking()
    const tablet = account.createDevice()
    const there = await tablet.open()
    await enter(there, 1)
    await agreeTo(there, 1)
    await enter(there, 2)
    expect([there.own.asking() !== null, there.runs(ROOM), tablet.ran.has(code(2)), state(there, 2)]).toEqual([true, [code(1)], false, 'changed'])
  })

  it('ask on a device that has the choice once the account has another list, until it’s answered', async () => {
    const {device, page} = await taking()
    const {items} = account.server.lists.at(-1)!
    account.server.lists.push({id: 'another', revision: 9, items: items.map(each => ({...each, changes: each.changes + 1}))})
    account.server.shows = undefined
    await account.tell()
    await enter(page, 2)
    expect([page.own.asking()?.id, page.runs(ROOM), device.ran.has(code(2)), state(page, 2)]).toEqual(['another', [code(1)], false, 'changed'])
    expect(people(page, 2), 'and nothing says that they needn’t').toBeNull()
  })

  it('change nothing else on another device when they have to ask on one that knew of no choice', async () => {
    account.server.inRoom.set('$1', code(1))
    const [phone, tablet] = [account.createDevice(), account.createDevice()]
    const page = await phone.open()
    await enter(page, 1)
    page.own.ofRooms.turnOff(ROOM, version(1))
    await settle()
    await enter(await tablet.open(), 1)
    const again = await phone.open()
    await enter(again, 1)
    await agreeTo(again, 1)
    await settle()
    const there = await tablet.open()
    await enter(there, 1)
    there.own.ofRooms.taking.stop(ROOM, version(1))
    await agree(there)
    const last = await phone.open()
    await enter(last, 1)
    expect([last.runs(ROOM), state(last, 1)], 'the yes was the last word').toEqual([[code(1)], 'on'])
  })

  it('ask after ten that nobody has looked at', async () => {
    const {page} = await taking()
    for (let n = 2; n <= 13; n++) {
      account.server.inRoom.set(`$${n}`, code(n))
      account.server.about.set(`$${n}`, {after: `version $${n - 1}`, afterId: `$${n - 1}`})
      await enter(page, n)
    }
    expect([news(page)[0].came.length, state(page, 13)]).toEqual([10, 'changed'])
  })

  it('leads back to the last one that they know, as their own for there', async () => {
    const {page} = await taking()
    await enter(page, 2)
    await enter(page, 3)
    await page.own.ofRooms.taking.goBack(ROOM, version(3), news(page)[0].came)
    await settle()
    expect([page.runs(ROOM), page.runs(OTHER), state(page, 3), news(page), page.own.list()[0].name]).toEqual([[code(1)], [], 'off', [], 'v1'])
    await enter(page, 4)
    expect(page.runs(ROOM)).toEqual([code(1)])
  })

  it('leads back, and still tells what came while that was going on', async () => {
    const {page} = await taking()
    await enter(page, 2)
    const [{came: shown}] = news(page)
    await enter(page, 3)
    await page.own.ofRooms.taking.goBack(ROOM, version(3), shown)
    expect(news(page)).toMatchObject([{came: await came(3), isOn: false}])
  })

  it('ask if one comes again that they had been told of and went back from', async () => {
    const {page} = await taking()
    await enter(page, 2)
    told(page)
    await enter(page, 1)
    await agreeTo(page, 1)
    await allow(page)
    await enter(page, 2)
    expect([page.runs(ROOM), state(page, 2)]).toEqual([[code(1)], 'changed'])
  })

  it('leads back to their own of that version, if that works there anyway', async () => {
    const {page} = await taking()
    await page.own.put(put(code(1)), 'mine')
    await enter(page, 2)
    expect([page.runs(ROOM), news(page)[0].isOwn]).toEqual([[code(1), code(2)], true])
    await page.own.ofRooms.taking.goBack(ROOM, version(2), news(page)[0].came)
    await settle()
    expect([page.runs(ROOM), page.own.list().length]).toEqual([[code(1)], 1])
  })
})

it('changes nothing that was removed or is for another conversation by the time its code is ready', async () => {
  const {own} = await account.createDevice().open()
  await own.put(put('a'), 'one')
  await own.put(put('b'), 'one')
  const back = own.goBack('one')
  own.setRooms('one', [ROOM])
  await expect(back).rejects.toThrow('changed while you were looking')
  expect(shownIn({own})).toMatchObject({name: 'b', rooms: [ROOM]})
  const shown = shownIn({own})
  const update = own.put(put('c'), 'one', shown)
  own.remove('one')
  await expect(update).rejects.toThrow('changed while you were looking')
  expect(own.list()).toEqual([])
})

it('brings back a version that was off, or in which achat got stuck, without turning it on, on any device', async () => {
  const {phone, tablet} = await sharing()
  const page = await phone.open()
  page.own.turnOff('one')
  await page.own.put(put('newer'), 'one')
  await settle()
  expect([page.runs(), page.own.previous('one')?.wasOff]).toEqual([['newer'], true])
  const other = await tablet.open()
  expect([other.runs(), other.own.previous('one')?.wasOff], 'it hears of both at once').toEqual([['newer'], true])
  await other.own.goBack('one')
  expect(other.runs()).toEqual([])
  await other.own.goBack('one')
  await settle()
  const again = await phone.open()
  await again.own.goBack('one')
  await settle()
  expect([again.runs(), shownIn(again).name, again.own.state('one').kind, again.own.previous('one')?.wasOff]).toEqual([[], 'code', 'off', false])
  expect((await tablet.open()).runs()).toEqual([])
  await (await phone.open()).own.goBack('one')
  await settle()
  expect((await phone.open({stuckIn: 'own one'})).own.state('one').kind).toBe('stuck')
  const last = await phone.open()
  await last.own.put(put('last'), 'one')
  await last.own.goBack('one')
  await settle()
  expect([last.runs(), shownIn(last).name]).toEqual([[], 'newer'])
})

it('starts nothing again on the device where achat got stuck in it, when another one goes back to it', async () => {
  const {phone, tablet} = await sharing()
  const page = await phone.open({stuckIn: 'own one'})
  await page.own.put(put('newer'), 'one')
  await settle()
  const other = await tablet.open()
  await other.own.goBack('one')
  await settle()
  expect(other.runs()).toEqual(['code'])
  phone.ran.clear()
  const here = await phone.open()
  expect([here.runs(), here.own.state('one').kind, phone.ran.has('code')]).toEqual([[], 'stuck', false])
  here.own.turnOn(shownIn(here))
  await settle()
  expect((await phone.open()).runs()).toEqual(['code'])
})

describe('long code, which the account has as a file', () => {
  const LONG = `long ${'x'.repeat(50_000)}`
  const poll = {id: 'poll', eventId: '$1', addedBy: '@bob:x'}
  const places = () => [...account.server.code.keys()]

  it('comes back by itself once a device that has it is opened, and until then another one says what’s the matter', async () => {
    const {phone, tablet} = await sharing()
    await (await phone.open()).own.put({...put(LONG), name: 'Long'}, 'one')
    await settle()
    const [at] = places().slice(-1)
    account.server.lost.add(at)
    const {own} = await tablet.open()
    expect([own.state('one').kind, account.server.lost.size]).toEqual(['lost', 1])
    await phone.open()
    expect(account.server.lost.size).toBe(0)
    const {own: again, runs} = await tablet.open()
    expect([again.state('one').kind, runs()]).toEqual(['on', [LONG]])
  })

  it('of a conversation is in the account too, so a new device has it also once its message is deleted', async () => {
    account.server.inRoom.set('$1', LONG)
    const {phone, tablet} = await sharing()
    const {extensions} = await phone.open()
    extensions.follow(ROOM, [poll])
    await extensions.turnOn(ROOM, poll, LONG)
    await settle()
    expect(places()).toHaveLength(2)
    account.server.inRoom.clear()
    const other = await tablet.open()
    other.extensions.follow(ROOM, [poll])
    await settle()
    expect([other.extensions.state(ROOM, poll).kind, other.runs(ROOM)]).toEqual(['on', ['code', LONG]])
  })

  it('of a conversation stays where it is when it’s turned off and on again, and goes once there’s short code', async () => {
    account.server.inRoom.set('$1', LONG).set('$2', 'short')
    const device = account.createDevice()
    const {extensions, own} = await device.open()
    extensions.follow(ROOM, [poll])
    await extensions.turnOn(ROOM, poll, LONG)
    await settle()
    const before = places()
    extensions.turnOff(ROOM, poll)
    await extensions.turnOn(ROOM, poll, LONG)
    await settle()
    expect([before.length, places()]).toEqual([1, before])
    await extensions.turnOn(ROOM, {...poll, eventId: '$2'}, 'short')
    await settle()
    expect(own.whole()[0].at).toBe('')
    await device.open()
    expect(places()).toEqual([])
  })

  it('holds up nothing else while it goes out: an off gets to the other devices, and so does one of its own', async () => {
    const {phone, tablet} = await sharing()
    const {own} = await phone.open()
    await own.put({...put('second'), name: 'Second'}, 'two')
    await settle()
    const upload = Promise.withResolvers<void>()
    account.server.uploading = upload.promise
    await own.put({...put(LONG), name: 'Long'}, 'one')
    const told = () => account.server.lists.at(-1)!.items
    const later = (isSo: () => void) => vi.waitFor(isSo)
    own.turnOff('two')
    await later(() => expect(isOn(told().find(({id}) => id === 'two')!)).toBe(false))
    expect(await hashOf('code'), 'nobody is told of code that isn’t there').toBe(told().find(({id}) => id === 'one')!.hash)
    expect(own.isUntold()).toBe(true)
    own.turnOff('one')
    await later(() => expect(isOn(told().find(({id}) => id === 'one')!)).toBe(false))
    own.turnOn(shownIn({own}))
    upload.resolve()
    await settle()
    await later(() => expect(told().find(({id}) => id === 'one')!.hash).toBe(own.list()[0].hash))
    expect([own.isUntold(), (await tablet.open()).runs()]).toEqual([false, [LONG]])
  })

  it('goes out again, less and less often, if that fails, and everything else is told meanwhile', async () => {
    const {phone} = await sharing()
    const {own} = await phone.open()
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    const save = vi.spyOn(account.chat.ownExtensions, 'save').mockRejectedValue(new Error('This server takes no more files today.'))
    await own.put({...put(LONG), name: 'Long'}, 'two')
    own.setRooms('one', [ROOM])
    await settle()
    const told = () => account.server.lists.at(-1)!.items
    expect([told().map(({id}) => id), told()[0].rooms, own.isUntold()]).toEqual([['one'], [ROOM], true])
    const {length} = save.mock.calls
    await settle()
    expect(save).toHaveBeenCalledTimes(length)
    save.mockRestore()
    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    expect(told().map(({id}) => id)).toEqual(['one', 'two'])
  })

  it('isn’t named in the account if it never got there and the browser lost it here, and the others keep the one before', async () => {
    const {phone, tablet} = await sharing()
    const {own} = await phone.open()
    vi.spyOn(account.chat.ownExtensions, 'save').mockRejectedValue(new Error('The connection was lost.'))
    await own.put({...put(LONG), name: 'Long'}, 'one')
    await settle()
    phone.kept.clear()
    const again = await phone.open()
    again.own.setRooms('one', [ROOM])
    await settle()
    expect(account.server.lists.at(-1)!.items.map(({hash}) => hash)).toEqual([await hashOf('code')])
    expect((await tablet.open()).runs()).toEqual(['code'])
  })

  it('is given up if it hangs, and the next one goes', async () => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    const {own} = await account.createDevice().open()
    const save = vi.spyOn(account.chat.ownExtensions, 'save').mockReturnValueOnce(new Promise(() => {}))
    await own.put({...put(LONG), name: 'Long'}, 'one')
    await own.put({...put(`${LONG}2`), name: 'Longer'}, 'two')
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
    expect(account.server.lists.at(-1)).toBeNull()
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    await vi.waitFor(() => expect(account.server.lists.at(-1)?.items.map(({id}) => id)).toContain('two'))
    expect(save.mock.calls[0][2]!.signal!.aborted, 'or two would go at once').toBe(true)
  })

  it('isn’t uploaded again by itself over a phone’s own connection if it’s large, but a new one of theirs is', async () => {
    const large = `long ${'x'.repeat(5_000_000)}`
    const device = account.createDevice()
    vi.stubGlobal('navigator', {...navigator, connection: {type: 'cellular'}})
    const {own} = await device.open()
    await own.put({...put(large), name: 'Large'}, 'one')
    await settle()
    const [at] = places()
    account.server.lost.add(at)
    await device.open()
    expect(account.server.lost.size).toBe(1)
    vi.stubGlobal('navigator', {...navigator, connection: {type: 'wifi'}})
    await device.open()
    expect(account.server.lost.size).toBe(0)
  })

  const LARGE = `long ${'x'.repeat(5_000_000)}`
  const over = (type: 'cellular' | 'wifi') => vi.stubGlobal('navigator', {...navigator, connection: {type}})
  /** As the chat does: above `most`, only the size is known. */
  const loadsLarge = () => vi.spyOn(account.chat.ownExtensions, 'load').mockImplementation(async ({at}, {most = Infinity, onProgress} = {}) => {
    const source = account.server.code.get(at)!
    if (source.length > most) throw new Larger(source.length)
    onProgress?.(source.length, source.length)
    return source
  })

  it('comes by itself to another device that agreed to the list, but not over a phone’s own connection if it’s large', async () => {
    const {phone, tablet} = await sharing()
    await (await phone.open()).own.put({...put(LARGE), name: 'Large'}, 'one')
    await settle()
    const load = loadsLarge()
    over('cellular')
    const first = await tablet.open()
    expect([first.own.state('one').kind, load.mock.calls.every(([, following]) => following!.most === 5_000_000)]).toEqual(['missing', true])
    over('wifi')
    expect((await tablet.open()).own.state('one').kind).toBe('on')
  })

  it('isn’t fetched for somebody who hasn’t looked at it or has it off, until they want to see it', async () => {
    const {phone, tablet} = await sharing()
    await (await phone.open()).own.put({...put(LARGE), name: 'Large'}, 'one')
    await settle()
    const load = loadsLarge()
    const another = await account.createDevice().open()
    await another.own.accept(another.own.asking()!, new Set())
    await settle()
    const isAsked = () => load.mock.calls.every(([, following]) => following!.most === 5_000_000)
    expect([another.own.state('one').kind, isAsked()]).toEqual(['new', true])
    ;(await phone.open()).own.turnOff('one')
    await settle()
    const {own} = await tablet.open()
    expect([own.state('one').kind, isAsked()]).toEqual(['off', true])
    expect(await own.get(shownIn({own}), {most: 6_000_000})).toBe(LARGE)
    expect(own.hasCode(shownIn({own}).hash)).toBe(true)
  })

  it('isn’t fetched again and again if the server has something else for it', async () => {
    const {phone, tablet} = await sharing()
    await (await phone.open()).own.put({...put(LONG), name: 'Long'}, 'one')
    await settle()
    const load = vi.spyOn(account.chat.ownExtensions, 'load').mockRejectedValue(new Another())
    await tablet.open()
    const {length} = load.mock.calls
    await account.tell()
    await settle()
    expect([length, load.mock.calls.length]).toEqual([1, 1])
  })

  it('isn’t fetched again and again if the device has no room for it', async () => {
    const {phone, tablet} = await sharing()
    await (await phone.open()).own.put({...put(LARGE), name: 'Large'}, 'one')
    await settle()
    const load = loadsLarge()
    const {own} = await (async () => {
      const opening = tablet.open()
      const {open} = caches
      vi.stubGlobal('caches', {...caches, open: async (name: string) => ({...await open(name), put: async () => { throw new Error('QuotaExceededError') }})})
      return opening
    })()
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    const whole = () => load.mock.calls.filter(([, following]) => following!.most === undefined).length
    expect([own.state('one').kind, whole()]).toEqual(['missing', 1])
    for (let i = 0; i < 5; i++) {
      await account.tell()
      await vi.advanceTimersByTimeAsync(10 * 60_000)
    }
    expect(whole()).toBe(1)
    vi.useRealTimers()
    await tablet.open()
    expect(whole(), 'nor at the next start').toBe(1)
    const {own: again} = await tablet.open()
    await again.get(shownIn({own: again}))
    expect([again.state('one').kind, [...tablet.stored.keys()].filter(key => key.includes('large'))]).toEqual(['on', []])
  })

  it('isn’t fetched by itself in a safe start, and comes at the next one if the connection broke before any of it was there', async () => {
    const {phone, tablet} = await sharing()
    await (await phone.open()).own.put({...put(LARGE), name: 'Large'}, 'one')
    await settle()
    const load = loadsLarge()
    await tablet.open({safe: true})
    expect(load.mock.calls.every(([, following]) => following!.most === 5_000_000)).toBe(true)
    const usual = load.getMockImplementation()!
    load.mockImplementation(async (from, following) => {
      if (following!.most === undefined) throw new Error('The connection was lost.')
      return usual(from, following)
    })
    expect((await tablet.open()).own.state('one').kind).toBe('missing')
    load.mockImplementation(usual)
    expect((await tablet.open()).own.state('one').kind).toBe('on')
  })

  it('of a conversation runs once somebody has got it with a press', async () => {
    account.server.inRoom.set('$1', LARGE)
    const {phone, tablet} = await sharing()
    const {extensions} = await phone.open()
    extensions.follow(ROOM, [poll])
    await extensions.turnOn(ROOM, poll, LARGE)
    await settle()
    account.server.code.clear()
    const {load} = account.chat.roomExtensions
    vi.spyOn(account.chat.roomExtensions, 'load').mockImplementation(async (roomId, extension, following = {}) => {
      if (following.most !== undefined) throw new Larger(LARGE.length)
      return load(roomId, extension)
    })
    over('cellular')
    const other = await tablet.open()
    other.extensions.follow(ROOM, [poll])
    await settle()
    expect(other.extensions.state(ROOM, poll).kind).toBe('missing')
    await other.own.ofRooms.load(account.chat, ROOM, poll)
    await settle()
    expect(other.extensions.state(ROOM, poll).kind).toBe('on')
  })

  it.each([['it’s large and goes over a phone’s own connection', LARGE, new Error('The connection was lost.')], ['the server will never take it', LONG, new Refused('Too large.')]])('isn’t uploaded again and again if %s', async (_, source, why) => {
    over('cellular')
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    const save = vi.spyOn(account.chat.ownExtensions, 'save').mockRejectedValue(why)
    const {own} = await account.createDevice().open()
    await own.put({...put(source), name: 'Large'}, 'one')
    for (let i = 0; i < 5; i++) {
      await settle()
      await vi.advanceTimersByTimeAsync(10 * 60_000)
    }
    expect([save.mock.calls.length, own.state('one').kind, own.isUntold()]).toEqual([1, 'on', true])
  })

  it('isn’t uploaded again while nobody knows whether the server still has it', async () => {
    const {phone} = await sharing()
    const {own} = await phone.open()
    await own.put({...put(LONG), name: 'Long'}, 'one')
    await settle()
    const isKept = vi.spyOn(account.chat.ownExtensions, 'isKept').mockRejectedValue(new Error('The server doesn’t answer.'))
    const save = vi.spyOn(account.chat.ownExtensions, 'save')
    await phone.open()
    expect([isKept.mock.calls.length > 0, save.mock.calls]).toEqual([true, []])
  })

  it('starts from the device’s own copy before anybody asks the server about it', async () => {
    const {phone} = await sharing()
    await (await phone.open()).own.put({...put(LONG), name: 'Long'}, 'one')
    await settle()
    const ran: string[][] = []
    const there = vi.spyOn(account.chat.ownExtensions, 'isKept').mockImplementation(() => new Promise(() => {}))
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    const opening = phone.open()
    await vi.waitFor(() => expect(there).toHaveBeenCalled())
    ran.push([...phone.ran].filter(source => source === LONG))
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    await opening
    expect(ran).toEqual([[LONG]])
  })

  it('doesn’t come between an off and the other devices while it’s being fetched', async () => {
    const {phone} = await sharing()
    const {own} = await phone.open()
    await own.put(put('second'), 'two')
    await settle()
    // Another device's new version of the first.
    const list = account.server.lists.at(-1)!
    const fetched = Promise.withResolvers<string>()
    vi.spyOn(account.chat.ownExtensions, 'load').mockReturnValue(fetched.promise)
    const hash = await hashOf(LONG)
    account.server.lists.push({...list, revision: list.revision + 1, items: list.items.map(each => (each.id === 'one' ? {...each, hash, at: 'new', changes: each.changes + 1} : each))})
    const telling = account.tell()
    await vi.waitFor(() => expect(account.chat.ownExtensions.load).toHaveBeenCalled())
    own.turnOff('two')
    await vi.waitFor(() => expect(isOn(account.server.lists.at(-1)!.items.find(({id}) => id === 'two')!)).toBe(false))
    account.server.code.set('new', LONG)
    fetched.resolve(LONG)
    await telling
    expect(own.state('one').kind).toBe('on')
  })

  it('leaves nothing behind if the person signs out while it’s on its way', async () => {
    const device = account.createDevice()
    const {own} = await device.open()
    const upload = Promise.withResolvers<void>()
    account.server.uploading = upload.promise
    await own.put({...put(LONG), name: 'Long'}, 'one')
    await vi.waitFor(() => expect([...device.stored.values()].join()).toContain('leftOver'))
    account.close()
    await forgetExtensions()
    upload.resolve()
    await settle()
    expect([[...device.stored.keys()], device.kept.size, account.server.lists]).toEqual([[], 0, [null]])
  })

  it('of a conversation doesn’t weigh its copy in the account as much as a yes to the next version on another device', async () => {
    account.server.inRoom.set('$1', LONG)
    // One that would lose if both weighed the same: the first in this order counts.
    const mine = await hashOf(LONG)
    const hash = (await Promise.all(Array.from({length: 50}, (_, n) => hashOf(`next ${n}`)))).find(each => each > mine)!
    const {extensions, own} = await account.createDevice().open()
    extensions.follow(ROOM, [poll])
    const upload = Promise.withResolvers<void>()
    account.server.uploading = upload.promise
    await extensions.turnOn(ROOM, poll, LONG)
    await vi.waitFor(() => expect(own.isUntold()).toBe(false))
    // Right before this device writes, another one says yes to the next version.
    account.server.meanwhile = async () => {
      const list = account.server.lists.at(-1)!
      account.server.lists.push({...list, revision: list.revision + 1, items: list.items.map(each => ({...each, hash, at: '', carried: {...each.carried!, eventId: '$2'}, changes: each.changes + 1}))})
    }
    upload.resolve()
    await settle()
    expect(account.server.lists.at(-1)!.items[0].hash).toBe(hash)
  })

  it('of a conversation that was refused takes no room in the account', async () => {
    account.server.inRoom.set('$1', LONG)
    const {extensions} = await account.createDevice().open()
    extensions.follow(ROOM, [poll])
    extensions.turnOff(ROOM, poll)
    await settle()
    expect(places()).toEqual([])
  })
})

describe('pictures of one’s own', () => {
  const seeds = () => pictureOf(new Uint8Array([1]), undefined, {caption: 'Seeds'})
  const earlier = {isEarlier: true}

  it('are on the person’s other devices, and not in the list', async () => {
    const [phone, tablet] = [account.createDevice(), account.createDevice()]
    const pictures = [await seeds()]
    await (await phone.open()).own.put({...put('code'), pictures}, 'one')
    await settle()
    expect(JSON.stringify(account.server.lists)).not.toContain('Seeds')
    const there = await tablet.open()
    await agree(there)
    expect(await there.own.pictures(shownIn(there))).toEqual(pictures)
  })

  it('are there at once, and get to the account once there’s a connection, also after achat was closed', async () => {
    const phone = account.createDevice()
    const pictures = [await seeds()]
    account.server.online = false
    const first = await phone.open()
    await first.own.put({...put('code'), pictures}, 'one')
    expect(await first.own.pictures(shownIn(first))).toEqual(pictures)
    account.server.online = true
    const {own} = await phone.open()
    await settle()
    expect(account.server.pictures.get(shownIn({own}).at)).toEqual(pictures)
  })

  it('stay with a version that comes without any, as what they are, until one brings its own', async () => {
    const {phone, tablet} = await sharing()
    const pictures = [await seeds()]
    const first = await phone.open()
    await first.own.put({...put('2'), pictures}, 'one')
    await settle()
    const there = await tablet.open()
    await there.own.put(put('3'), 'one') // which this device has to ask the account about
    expect(await there.own.pictures(shownIn(there))).toEqual([{...pictures[0], ...earlier}])
    await there.own.put(put('4'), 'one')
    expect(await there.own.pictures(shownIn(there))).toEqual([{...pictures[0], ...earlier}])
    const others = [{...pictures[0], caption: 'More'}]
    await there.own.put({...put('5'), pictures: others}, 'one')
    expect(await there.own.pictures(shownIn(there))).toEqual(others)
  })

  it('are those of the version that somebody goes back to, and not those of the one they leave', async () => {
    const {own} = await account.createDevice().open()
    const pictures = [await seeds()]
    await own.put(put('1'), 'one')
    await own.put({...put('2'), pictures}, 'one')
    await own.goBack('one')
    expect(await own.pictures(shownIn({own}))).toEqual([])
    await own.goBack('one')
    expect(await own.pictures(shownIn({own}))).toEqual(pictures)
  })

  it('come along when a yes in a chat updates their own one, and those of the one before stay as earlier ones if it has none', async () => {
    const pictures = [await seeds()]
    const codeOf = (n: number) => `/** @name Seeds */ // ${n}`
    const {own, extensions} = await account.createDevice().open()
    await own.put({...put(codeOf(1)), name: 'Seeds'}, 'one')
    const say = async (n: number, those?: typeof pictures) => {
      const now = {id: 'x', eventId: `$${n}`, addedBy: '@bob:x'}
      extensions.follow('!a:x', [now])
      await extensions.turnOn('!a:x', now, codeOf(n), {version: `${n}`, pictures: those})
      await account.settle()
      return own.pictures(shownIn({own}))
    }
    expect(await say(2, pictures)).toEqual(pictures)
    expect(await say(3)).toEqual([{...pictures[0], ...earlier}])
  })

  const bob = {id: '@bob:x', name: 'Bob', isChanged: false, isSure: true}
  /** One with pictures, which another device of the person has, too, but not what its pictures are. */
  const withPictures = async () => {
    const [pictures, {phone, tablet}] = [[await seeds()], await sharing()]
    const first = await phone.open()
    await first.own.put({...put('2'), from: bob, pictures}, 'one')
    await settle()
    await tablet.open()
    return {pictures, before: pictures.map(picture => ({...picture, ...earlier})), phone, tablet}
  }

  it('come back with the version before on a device that had only heard of it, also once the account has let go of that', async () => {
    const {pictures, before, phone, tablet} = await withPictures()
    await (await phone.open()).own.put({...put('3'), from: bob}, 'one')
    await settle()
    await tablet.open()
    await phone.open() // which ends the place of the one before
    expect(account.server.pictures.size).toBe(1)
    const {own} = await tablet.open()
    expect(await own.pictures(shownIn({own}))).toEqual(before)
    await own.goBack('one')
    await settle()
    expect(account.server.pictures.get(shownIn({own}).at)).toEqual(pictures)
  })

  it.each([['the account can’t be asked', true], ['it doesn’t answer', false]])('aren’t taken for none while %s', async (_, isRefused) => {
    const {before, pictures, tablet} = await withPictures()
    tablet.stored.forEach((value, key) => tablet.stored.set(key, value.replace(/"pictures":\{.*?\]\}/, '"pictures":{}'))) // as if it never asked
    expect([...tablet.stored.values()].join()).not.toContain('Seeds')
    const asked = vi.spyOn(account.chat.ownExtensions, 'pictures').mockImplementation(() => (isRefused ? Promise.reject(new Error('You’re offline.')) : new Promise(() => {})))
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    const opening = tablet.open()
    await vi.advanceTimersByTimeAsync(3000)
    const first = await opening
    await first.own.put({...put('3'), from: bob}, 'one')
    const settling = settle()
    await vi.advanceTimersByTimeAsync(3000)
    await settling
    expect(account.server.lists.at(-1)!.items[0].name, 'the others wait').toBe('2')
    asked.mockRestore()
    const {own} = await tablet.open()
    expect(account.server.lists.at(-1)!.items[0].name).toBe('3')
    expect(account.server.pictures.get(shownIn({own}).at)).toEqual(before)
    await own.goBack('one')
    expect(await own.pictures(shownIn({own}))).toEqual(pictures)
  })

  it('hold up nothing where there are none: two with the same new code get to the account together', async () => {
    const {own} = await account.createDevice().open()
    account.server.online = false
    await own.put(put('code'), 'one')
    await own.put(put('code', ['!a:x']), 'two')
    await settle()
    account.server.online = true
    await account.tell()
    dispatchEvent(new Event('online'))
    await settle()
    expect([account.server.code.size, own.isUntold()]).toEqual([2, false])
  })

  it('aren’t cleared away with the version before as long as this device couldn’t ask for them', async () => {
    const {pictures, phone, tablet} = await withPictures()
    tablet.stored.forEach((value, key) => tablet.stored.set(key, value.replace(/"pictures":\{.*?\]\}/, '"pictures":{}')))
    const asked = vi.spyOn(account.chat.ownExtensions, 'pictures').mockRejectedValue(new Error('You’re offline.'))
    const first = await tablet.open()
    await first.own.put(put('another'), 'two') // what was in the list then goes at a later start
    await settle()
    await (await phone.open()).own.put({...put('3'), from: bob}, 'one')
    await settle()
    await tablet.open()
    await tablet.open()
    asked.mockRestore()
    const {own} = await tablet.open()
    await own.goBack('one')
    expect(await own.pictures(shownIn({own}))).toEqual(pictures)
  })

  it('stay with the same code when it’s added once more, without anybody naming them', async () => {
    const {pictures, tablet} = await withPictures()
    const {own} = await tablet.open()
    await own.put({...put('2', ['!a:x']), from: bob}, 'two')
    await settle()
    expect([...account.server.pictures.values()].filter(those => those.length)).toEqual([pictures, pictures])
    await own.put({...put('2'), from: bob}, 'one')
    expect(await own.pictures(shownIn({own})), 'nor are they of an earlier version then').toEqual(pictures)
  })

  it('never stand with somebody else’s version, in one’s own or by a yes in a chat, but do with what the person wrote', async () => {
    const {before, tablet} = await withPictures()
    const {own, extensions} = await tablet.open()
    const now = {id: 'x', eventId: '$1', addedBy: '@eve:x'}
    const shownNow = () => own.pictures(shownIn({own}))
    await own.put({...put('3'), from: {...bob, id: '@eve:x'}}, 'one')
    expect(await shownNow()).toEqual([])
    await own.goBack('one')
    // Whoever isn't verified is the same person all the same. The page says how sure achat is of that.
    for (const [name, from, expected] of [['4', {...bob, id: '@me:x'}, before], ['5', null, before], ['6', {...bob, isSure: false}, before]] as const) {
      await own.put({...put(name), from}, 'one')
      expect(await shownNow()).toEqual(expected)
      await own.goBack('one')
    }
    const code = '/** @name 2 */'
    extensions.follow('!a:x', [now])
    await extensions.turnOn('!a:x', now, code, {version: '1', from: {...bob, id: '@eve:x'}})
    expect([await own.code(shownIn({own}).hash), await shownNow()]).toEqual([code, []])
  })

  it('come along from the one before by a yes in a chat, on a device that had only heard of it', async () => {
    const {before, tablet} = await withPictures()
    const {own, extensions} = await tablet.open()
    const now = {id: 'x', eventId: '$1', addedBy: '@bob:x'}
    extensions.follow('!a:x', [now])
    await extensions.turnOn('!a:x', now, '/** @name 2 */', {version: '1', from: bob})
    await settle()
    expect(account.server.pictures.get(shownIn({own}).at)).toEqual(before)
  })
})
