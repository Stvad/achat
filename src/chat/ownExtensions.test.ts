import {createHash} from 'node:crypto'
import {expect, it, vi} from 'vitest'
import type {OwnExtension} from './api'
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
  const write = (state: Kept['state']) => async ({event_type, content}: {event_type: string; content: unknown}) => {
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
  return {kept, setSealedData, device}
}
const extension = (over: Partial<OwnExtension> = {}): OwnExtension => ({id: 'one', carried: null, name: 'a', from: null, hash: 'h', at: 'p', rooms: null, removed: false, changes: 1, offs: {phone: [2, 1]}, ...over})
const read = async (own: ReturnType<ReturnType<typeof setUp>['device']>) => {
  await vi.waitFor(() => expect(own.list()).not.toBeUndefined())
  return own.list()
}

it('has on the other device what was put in, and says at once what’s there when changing it', async () => {
  const {device, kept} = setUp()
  const own = device()
  const list = {id: 'l', revision: 1, items: [extension()]}
  await own.update(now => { expect(now).toBeNull(); return list })
  expect(kept.get(LIST)?.state).toBe('sealed')
  const other = device()
  await other.update(now => { expect(now).toMatchObject(list); return null })
  expect(await read(other)).toMatchObject(list)
})

it('gives exactly the code that’s asked for, and none that the server could have written', async () => {
  const {device, kept} = setUp()
  const own = device()
  await own.save('p1', 'code')
  const [[place, code]] = kept
  const hash = createHash('sha256').update('code').digest('hex')
  const from = {at: 'p1', hash}
  expect(place, 'so that the server can’t recognize public code').not.toContain(hash)
  expect(await own.load(from)).toBe('code')
  for (const odd of [{...code, state: 'plain' as const}, {...code, content: {source: 'other'}}, {...code, content: null}]) {
    kept.set(place, odd)
    await expect(own.load(from)).rejects.toThrow('hasn’t arrived')
  }
  kept.set(place, code)
  await own.forget('p1')
  await expect(own.load(from)).rejects.toThrow('hasn’t arrived')
})

it('leaves out entries it can’t make sense of, above all about where they may run', async () => {
  const odd = [null, extension({id: ''}), {...extension(), hash: null}, {...extension(), rooms: undefined}, {...extension(), rooms: 'all'}, {...extension(), rooms: [7]},
    {...extension(), changes: -1}, ...[undefined, [], {phone: 1}, {phone: [1, 2]}, {phone: [1.5, 1]}, {phone: [1]}].map(offs => ({...extension(), offs})), {...extension(), removed: undefined},
    ...[undefined, 'x', {roomId: '!a:x', id: 'poll'}, {roomId: '', id: 'poll', eventId: '$1'}].map(carried => ({...extension(), carried}))]
  const ofRoom = extension({id: 'two', carried: {roomId: '!a:x', id: 'poll', eventId: '$1'}, rooms: ['!a:x']})
  const {device} = setUp(new Map([[LIST, {state: 'sealed', content: {id: 'l', revision: 1, extensions: [...odd, extension(), ofRoom]}}]]))
  expect((await read(device()))?.items).toEqual([extension(), ofRoom])
})

it('reads what’s said of a conversation’s one, lets new versions ask if that makes no sense, and takes none that hides what came', async () => {
  const [version, takes, came] = ['v', {people: ['@ann:x'], offs: {}, asks: {phone: 1}}, [{version: 'u', eventId: '$1', nth: 1, hash: 'h', by: '@ann:x', name: 'Ann'}, {version: 'v', eventId: '', nth: 2, told: true as const, hash: '', by: '', name: ''}]]
  const ofRoom = extension({carried: {roomId: '!a:x', id: 'poll', eventId: '$1'}, rooms: ['!a:x'], version, asks: {phone: 1}, came})
  const read1 = async (over: object) => {
    const {device} = setUp(new Map([[LIST, {state: 'sealed', content: {id: 'l', revision: 1, extensions: [{...ofRoom, ...over}]}}]]))
    return (await read(device()))?.items[0]
  }
  expect(await read1({takes})).toEqual({...ofRoom, takes})
  for (const odd of [undefined, null, 'x', {...takes, people: []}, {...takes, people: [7]}, {...takes, offs: {phone: 'x'}}, {people: takes.people}, {...takes, asks: [1]}]) expect((await read1({takes: odd}))?.takes, JSON.stringify(odd)).toBeUndefined()
  for (const odd of [{asks: {phone: -1}}, {asks: 'x'}, {came: 'x'}, {came: [{hash: 'h'}]}, {came: [{...came[0], hash: ''}]}, {came: [{...came[0], told: 'yes'}]}]) expect(await read1({takes, ...odd}), JSON.stringify(odd)).toBeUndefined()
  expect(await read1({takes, carried: null}), 'nothing of that is for one’s own').toEqual(extension({rooms: ['!a:x']}))
})

it('keeps an extension whatever is said of whose it was, and that only if it makes sense', async () => {
  const from = {id: '@ann:x', name: 'Ann', isChanged: false, isSure: true}
  const items = [from, undefined, 'Ann', {id: '@ann:x'}, {...from, id: ''}, {...from, isChanged: 'no'}, {...from, isSure: undefined}, {...from, more: 1}, {...from, sentAt: 7}, {...from, sentAt: 'then'}].map(from => ({...extension(), from}))
  const {device} = setUp(new Map([[LIST, {state: 'sealed', content: {id: 'l', revision: 1, extensions: items}}]]))
  expect((await read(device()))?.items.map(({from}) => from)).toEqual([from, null, null, null, null, null, null, from, {...from, sentAt: 7}, from])
})

it('starts a change from the last answer of the server before it saves, because what comes in between is overwritten', async () => {
  const {kept, setSealedData} = setUp(new Map([[LIST, {state: 'sealed', content: {id: 'l', revision: 1, write: 'first', extensions: [extension()]}}]]))
  const sealedData = vi.fn(async () => ({...kept.get(LIST)!, can_seal: true}))
  const {engine} = fakeEngine({account: {setSealedData, sealedData}, session: {syncStatus: async () => ({state: 'live'})}})
  const own = createOwnExtensions({engine, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore)
  const make = vi.fn((now: Parameters<Parameters<typeof own.update>[0]>[0]) => ({id: now!.id, revision: 2, items: now!.items}))
  await own.update(make)
  const [asked, made, saved] = [sealedData, make, setSealedData].map(({mock}) => mock.invocationCallOrder)
  expect(asked.filter(at => at > made[0] && at < saved[0])).toEqual([])
})

it('refuses what’s too long', async () => {
  const {device, setSealedData} = setUp()
  await expect(device().save('p1', 'x'.repeat(45_000))).rejects.toThrow('too long')
  expect(setSealedData).not.toHaveBeenCalled()
})
