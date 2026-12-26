import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {forgetExtensions} from './approvals'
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
/** Two devices that share a list with one extension, `one`. */
const sharing = async () => {
  const [phone, tablet] = [account.createDevice(), account.createDevice()]
  await (await phone.open()).own.put(put('code'), 'one')
  await settle()
  await agree(await tablet.open())
  return {phone, tablet}
}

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
  await expect(own.accept({...asked, revision: 0}, new Set(['one']))).rejects.toThrow('changed meanwhile')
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
  third.own.turnOn('zero', unknown.hash)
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
  const hashes = account.server.lists.flatMap(list => list?.items.map(({hash}) => hash) ?? [])
  expect(hashes).toHaveLength(2)
  expect(hashes.filter(hash => !account.server.code.has(hash))).toEqual([])
})

it('leaves off one whose code couldn’t be shown, until it has been', async () => {
  await (await account.createDevice().open()).own.put(put('code'), 'one')
  await settle()
  const [[hash, source]] = account.server.code
  account.server.code.clear()
  const {own, runs} = await account.createDevice().open()
  await own.accept(own.asking()!, new Set())
  account.server.code.set(hash, source)
  await account.tell()
  own.setRooms('one', null) // anything that makes it look again
  await settle()
  expect([runs(), own.state('one').kind]).toEqual([[], 'new'])
  expect(() => own.turnOn('one', 'something else')).toThrow('changed meanwhile')
  own.turnOn('one', hash)
  await settle()
  expect(runs()).toEqual(['code'])
})

it('follows what another device decides, and leaves nothing of the old code', async () => {
  const {phone, tablet} = await sharing()
  const first = await phone.open()
  first.own.turnOff('one')
  await settle()
  expect((await tablet.open()).runs()).toEqual([])
  await (await phone.open()).own.put(put('better'), 'one')
  await settle()
  const {runs} = await tablet.open()
  expect([runs(), [...tablet.kept.values()]]).toEqual([['better'], ['better']])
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
  expect(account.server.lists.at(-1)!.items.map(({on, removed}) => [on, removed]), 'and puts it right').toEqual([[false, false], [false, true]])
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
  expect(account.server.lists.at(-1)!.items.map(({name, on}) => [name, on])).toEqual([['code', true], ['off', false]])
  expect([...account.server.code.values()].sort()).toEqual(['code', 'off'])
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
  expect([runs(), own.state('one').kind, account.server.lists.at(-1)!.items[0].on]).toEqual([['fine'], 'stuck', true])
  own.turnOn('one')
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
  expect([runs(), account.server.lists.at(-1)!.items[0].on]).toEqual([[], false])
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
