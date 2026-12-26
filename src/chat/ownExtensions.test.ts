import {expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createOwnExtensions} from './ownExtensions'

const LIST = 'dev.achat.extensions'
interface Kept {
  state: 'sealed' | 'plain' | 'locked'
  content: unknown
}
/** The account's data, which all devices see at once here. How changes arrive late is in reminders.fuzz.test.ts. */
const setUp = (kept = new Map<string, Kept>()) => {
  const order: string[] = []
  const write = (state: Kept['state']) => async ({event_type, content}: {event_type: string; content: unknown}) => {
    order.push(event_type)
    kept.set(event_type, {state, content: structuredClone(content)})
    return null
  }
  const setSealedData = vi.fn(write('sealed'))
  const device = () => createOwnExtensions({
    engine: fakeEngine({
      account: {sealedData: async ({event_type}: {event_type: string}) => ({...kept.get(event_type) ?? {state: 'plain', content: null}, can_seal: true}), setSealedData, setData: write('plain')},
      session: {syncStatus: async () => ({state: 'live'})},
    }).engine, changed: async () => {}, onDispose: () => {},
  } as unknown as ChatCore)
  return {kept, order, setSealedData, device}
}
const read = (own: ReturnType<ReturnType<typeof setUp>['device']>) => vi.waitFor(() => {
  const list = own.list()
  expect(list).not.toBeNull()
  return list!
})

it('has on the other device what was put in, with its code', async () => {
  const {device} = setUp()
  await device().put({name: 'Big text', source: 'code', rooms: ['!a:x']})
  const other = device()
  const [one] = await read(other)
  expect(one).toMatchObject({name: 'Big text', on: true, rooms: ['!a:x']})
  expect(await other.load(one)).toBe('code')
})

it('switches one off and on for all devices, and takes it away with its code', async () => {
  const {device, kept} = setUp()
  const own = device()
  await own.put({name: 'a', source: 'code', rooms: null})
  const [{id}] = own.list()!
  await own.change(id, {on: false})
  expect((await read(device()))[0].on).toBe(false)
  await own.remove(id)
  expect(await read(device())).toEqual([])
  expect(kept.get(`dev.achat.extension.${id}`)?.content).toEqual({})
})

it('puts a new version in the place of the old one, and writes the code before the list says so', async () => {
  const {device, order} = setUp()
  const own = device()
  await own.put({name: 'a', source: 'one', rooms: null})
  const [before] = own.list()!
  order.length = 0
  await own.put({name: 'a', source: 'two', rooms: null}, before.id)
  expect(order).toEqual([`dev.achat.extension.${before.id}`, LIST])
  expect(own.list()).toHaveLength(1)
  expect(await own.load(own.list()![0])).toBe('two')
  await expect(own.load(before), 'code that isn’t what the list says').rejects.toThrow('hasn’t arrived')
})

it('gives no code that the server could have written', async () => {
  const {device, kept} = setUp()
  const own = device()
  await own.put({name: 'a', source: 'code', rooms: null})
  const [one] = own.list()!
  kept.set(`dev.achat.extension.${one.id}`, {state: 'plain', content: {source: 'code'}})
  await expect(own.load(one)).rejects.toThrow('hasn’t arrived')
})

it('leaves out entries it can’t make sense of, above all about where they may run', async () => {
  const fine = {id: 'a', name: '', hash: 'h', on: true, rooms: null}
  const odd = [null, {...fine, id: ''}, {...fine, on: 'yes'}, {...fine, hash: null}, {...fine, rooms: undefined}, {...fine, rooms: 'all'}, {...fine, rooms: [7]}]
  const {device} = setUp(new Map([[LIST, {state: 'sealed', content: {id: 'l', revision: 1, extensions: [...odd, fine]}}]]))
  expect(await read(device())).toEqual([fine])
})

it('refuses what’s too long, and keeps the one that was there', async () => {
  const {device, setSealedData} = setUp()
  await expect(device().put({name: 'a', source: 'x'.repeat(45_000), rooms: null})).rejects.toThrow('too long')
  expect(setSealedData).not.toHaveBeenCalled()
})

it('saves them again as the next version, whatever the server has by now', async () => {
  const {device, kept} = setUp()
  const own = device()
  await own.put({name: 'a', source: 'code', rooms: null})
  const old = structuredClone([...kept])
  await own.change(own.list()![0].id, {on: false})
  const [has, version] = [own.list()!, own.version()!]
  for (const now of [old, []]) {
    kept.clear()
    now.forEach(([type, value]) => kept.set(type, value))
    const next = device()
    await next.saveAgain(has.map(each => ({...each, source: 'code'})), version)
    expect(next.version()).toEqual({id: version.id, revision: version.revision + 1})
    expect(next.list()).toEqual(has)
    expect(await next.load(has[0])).toBe('code')
  }
})
