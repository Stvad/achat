import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, OwnExtension} from '@/chat/api'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {textLinksFacet} from '../extensionPoints'
import {forgetExtensions} from './approvals'
import {createExtensions} from './running'

const [ROOM, OTHER] = ['!a:x', '!b:x']
const settle = () => new Promise(resolve => setTimeout(resolve, 5))

/** The account's list, which every device reads. `version` null: there's none. */
let account: {id: string; revision: number; list: OwnExtension[]} | null
let codes: Map<string, string>
let online: boolean
let listeners: Set<() => void>
const tell = async () => { listeners.forEach(listener => listener()); await settle() }

const save = async (change: (list: readonly OwnExtension[]) => OwnExtension[]) => {
  if (!online) throw new Error('You’re offline.')
  account = {id: account?.id ?? crypto.randomUUID(), revision: (account?.revision ?? 0) + 1, list: change(account?.list ?? [])}
}
const chat = {
  subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
  ownExtensions: {
    list: () => account?.list ?? [], version: () => account && {id: account.id, revision: account.revision},
    load: async ({id, hash}: OwnExtension) => {
      const source = codes.get(id)
      if (source === undefined || await hashOf(source) !== hash) throw new Error('hasn’t arrived')
      return source
    },
    put: async ({name, source, rooms}, id = 'one') => {
      const hash = await hashOf(source)
      await save(list => [...list.filter(each => each.id !== id), {id, name, hash, on: true, rooms}])
      codes.set(id, source)
    },
    change: (id, change) => save(list => list.map(each => (each.id === id ? {...each, ...change} : each))),
    remove: id => save(list => list.filter(each => each.id !== id)), dropUnreadable: async () => {},
    saveAgain: async (extensions, {id, revision}) => {
      extensions.forEach(each => codes.set(each.id, each.source))
      account = {id, revision: Math.max(revision, account?.revision ?? 0) + 1, list: extensions.map(({id, name, hash, on, rooms}) => ({id, name, hash, on, rooms}))}
    },
  },
} satisfies Pick<ChatApi, 'ownExtensions' | 'subscribe'>

const loaded = vi.fn()
/** Ends the page that is open. Only one is at a time, because a device's storage has to be in place for it. */
let close = () => {}
/** A device has its own storage. */
const createDevice = () => {
  const [stored, kept] = [new Map<string, string>(), new Map<string, string>()]
  return {
    kept, stored,
    start: async ({safe = false, connected = true, stuckIn = null as string | null} = {}) => {
      close()
      if (stuckIn) stored.set('achat.extensions-running', JSON.stringify([stuckIn]))
      vi.stubGlobal('localStorage', new Proxy({}, {
        ownKeys: () => [...stored.keys()], getOwnPropertyDescriptor: () => ({enumerable: true, configurable: true}),
        get: (_, name) => ({getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key)})[name as 'getItem'],
      }))
      vi.stubGlobal('caches', {
        open: async () => ({put: async (key: string, value: Response) => void kept.set(key, await value.text()), match: async (key: string) => (kept.has(key) ? new Response(kept.get(key)) : undefined), delete: async (key: string) => kept.delete(key)}),
        delete: async () => kept.clear(),
      })
      const extensions = createExtensions({runtime: resolveFacetRuntimeSync([]), userId: '@me:x', safe, load: async address => {
        const source = kept.get(address)!
        loaded(source)
        return {default: ({textLinksFacet: points}) => points.of({id: source, find: () => []})}
      }})
      const disconnect = extensions.connect(connected ? chat : {...chat, ownExtensions: {...chat.ownExtensions, list: () => null, version: () => null}})
      close = () => {
        disconnect()
        extensions.dispose()
      }
      await settle()
      return {extensions, own: extensions.own, runs: (roomId: string | null = null) => extensions.layers.read(textLinksFacet, roomId).map(({id}) => id)}
    },
  }
}
const put = (source: string, rooms: readonly string[] | null = null) => ({name: source, source, rooms})

beforeEach(() => {
  account = null
  codes = new Map()
  online = true
  listeners = new Set()
  loaded.mockClear()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  close()
  close = () => {}
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('runs what the person turned on, everywhere or only in the rooms they named', async () => {
  const {own, runs} = await createDevice().start()
  await own.put(put('all'))
  await own.put(put('here', [ROOM]), 'two')
  await settle()
  expect([runs(), runs(ROOM), runs(OTHER)]).toEqual([['all'], ['all', 'here'], ['all']])
  await own.setRooms('two', [OTHER])
  await settle()
  expect([runs(ROOM), runs(OTHER)]).toEqual([['all'], ['all', 'here']])
  expect(own.state('one').kind).toBe('on')
})

it('starts from its own copy, before the account is there', async () => {
  const device = createDevice()
  await (await device.start()).own.put(put('code'))
  expect((await device.start({connected: false})).runs()).toEqual(['code'])
})

it('runs nothing from another device until the person has seen it', async () => {
  await (await createDevice().start()).own.put(put('code'))
  loaded.mockClear()
  const {own, runs} = await createDevice().start()
  expect(own.asking()?.map(({name}) => name)).toEqual(['code'])
  expect(own.list()).toEqual([])
  expect(loaded).not.toHaveBeenCalled()
  await expect(own.put(put('mine'), 'two')).rejects.toThrow('Look first')
  await own.accept(own.asking()!)
  await settle()
  expect([own.asking(), runs()]).toEqual([null, ['code']])
})

it('takes a yes only for what was shown', async () => {
  await (await createDevice().start()).own.put(put('code'))
  const {own, runs} = await createDevice().start()
  const shown = own.asking()!
  await chat.ownExtensions.put(put('better'), 'one')
  await expect(own.accept(shown)).rejects.toThrow('changed meanwhile')
  expect([runs(), own.list()]).toEqual([[], []])
})

it('asks also after it has seen a list with nothing in it, or nothing on', async () => {
  const phone = await createDevice().start()
  await phone.own.put(put('code'))
  await chat.ownExtensions.change('one', {on: false})
  const {own, runs} = await createDevice().start()
  await chat.ownExtensions.change('one', {on: true})
  await tell()
  expect([own.asking()?.length, runs()]).toEqual([1, []])
})

it('follows what another device decides, at once', async () => {
  const [phone, tablet] = [createDevice(), createDevice()]
  await (await phone.start()).own.put(put('code'))
  const {own, runs} = await tablet.start()
  await own.accept(own.asking()!)
  await chat.ownExtensions.change('one', {on: false})
  await tell()
  expect([runs(), own.state('one').kind]).toEqual([[], 'off'])
  await chat.ownExtensions.put(put('better'), 'one')
  await tell()
  expect(runs()).toEqual(['better'])
  expect([...tablet.kept.values()], 'nothing is left of the old one').toEqual(['better'])
})

it('takes nothing older than what it had, which only the server could bring', async () => {
  const device = createDevice()
  const {own, runs} = await device.start()
  await own.put(put('code'))
  const before = structuredClone(account)
  await own.turnOff('one')
  account = before
  await tell()
  expect([runs(), own.state('one').kind]).toEqual([[], 'off'])
  const next = await device.start()
  expect([next.runs(), next.own.asking()]).toEqual([[], null])
  expect(next.own.isBehind()).toBe(true)
  await expect(next.own.put(put('more'), 'two'), 'it would bring back the old list').rejects.toThrow('doesn’t have what this device has')
  expect(account).toEqual(before)
  await next.own.saveAgain()
  expect([next.own.isBehind(), account!.list[0].on, account!.id]).toEqual([false, false, before!.id])
  await next.own.put(put('more'), 'two')
  await settle()
  expect(next.runs()).toEqual(['more'])
})

it('goes on with its copy when the account lost the list, and can save it again', async () => {
  const device = createDevice()
  const first = await device.start()
  await first.own.put(put('code'))
  await first.own.put(put('other'), 'two')
  await first.own.turnOff('two')
  account = null
  codes.clear()
  const {own, runs} = await device.start()
  expect([runs(), own.isBehind()]).toEqual([['code'], true])
  await own.saveAgain()
  expect([runs(), own.isBehind()]).toEqual([['code'], false])
  expect(account!.list.map(({name, on}) => [name, on])).toEqual([['code', true], ['other', false]])
})

it('turns one off here without a connection, and says that the others don’t know', async () => {
  const device = createDevice()
  const {own, runs} = await device.start()
  await own.put(put('code'))
  online = false
  await expect(own.turnOff('one')).rejects.toThrow('off on this device')
  expect([runs(), own.state('one').kind]).toEqual([[], 'off'])
  // Another device changes something else about it, not knowing.
  online = true
  await chat.ownExtensions.put(put('better'), 'one')
  online = false
  await tell()
  expect((await device.start()).runs()).toEqual([])
  online = true
  await chat.ownExtensions.change('one', {rooms: [ROOM]})
  await tell()
  expect([account!.list[0].on, own.state('one').kind], 'now they know').toEqual([false, 'off'])
  const next = await device.start()
  await next.own.turnOn('one')
  await settle()
  expect(next.runs(ROOM)).toEqual(['better'])
})

it('waits for code that hasn’t arrived, and runs no other in its place', async () => {
  const {own, runs} = await createDevice().start()
  await own.put(put('code'))
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const soon = async () => { for (let i = 0; i < 50; i++) await new Promise(resolve => setImmediate(resolve)) }
  try {
    await chat.ownExtensions.put(put('better'), 'one')
    codes.set('one', 'something else')
    listeners.forEach(listener => listener())
    await soon()
    expect([runs(), own.state('one').kind]).toEqual([[], 'missing'])
    codes.set('one', 'better')
    vi.advanceTimersByTime(6000)
    await soon()
    expect(runs()).toEqual(['better'])
  } finally {
    vi.useRealTimers()
  }
})

it('leaves off one that achat got stuck with, on that device, until the person turns it on again', async () => {
  const device = createDevice()
  await (await device.start()).own.put(put('code'))
  const {own, runs} = await device.start({stuckIn: 'own one'})
  expect([runs(), own.state('one').kind, account!.list[0].on]).toEqual([[], 'stuck', true])
  await own.turnOn('one')
  await settle()
  expect(runs()).toEqual(['code'])
})

it('runs none in a safe start, and can turn one off there', async () => {
  const device = createDevice()
  await (await device.start()).own.put(put('code'))
  const {own, runs} = await device.start({safe: true})
  expect([runs(), own.state('one').kind]).toEqual([[], 'safe'])
  await own.turnOff('one')
  expect((await device.start()).runs()).toEqual([])
})

it('leaves nothing on the device after signing out', async () => {
  const device = createDevice()
  await (await device.start()).own.put(put('code'))
  await forgetExtensions()
  expect([device.kept.size, [...device.stored.keys()]]).toEqual([0, []])
})
