import {createHash} from 'node:crypto'
import {describe, expect, it, vi} from 'vitest'
import type {OwnExtension} from './api'
import type {ChatCore} from './core'
import {Gone} from './codeFiles'
import {keepFiles} from './codeFiles.testing'
import {fakeEngine} from './engine.testing'
import {pictureOf} from './extensionPictures.testing'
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
  const about = {can_seal: true}
  const server = keepFiles()
  const device = () => createOwnExtensions({
    engine: {...server, ...fakeEngine({
      account: {sealedData: async ({event_type}: {event_type: string}) => ({...kept.get(event_type) ?? {state: 'plain', content: null}, ...about}), setSealedData, setData: write('plain')},
      session: {syncStatus: async () => ({state: 'live'})},
    }).engine}, changed: async () => {}, onDispose: () => {},
  } as unknown as ChatCore)
  return {kept, setSealedData, device, server, about}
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
    await expect(own.load(from)).rejects.toThrow('doesn’t have its code yet')
  }
  kept.set(place, code)
  await own.forget('p1')
  await expect(own.load(from)).rejects.toThrow('doesn’t have its code yet')
})

it('has the pictures beside the code, which stay when only the code is saved again, and go if it gets too long with them', async () => {
  const {device, kept} = setUp()
  const own = device()
  const pictures = [await pictureOf(new Uint8Array([1]), undefined, {caption: 'x'.repeat(200)})]
  const from = (at: string, source: string) => ({at, hash: createHash('sha256').update(source).digest('hex')})
  const [LONG, TIGHT] = ['x'.repeat(50_000), 'x'.repeat(44_900)]
  for (const [at, source] of [['p1', 'code'], ['p2', LONG]]) {
    await own.save(at, source, {}, pictures)
    await own.save(at, source)
    expect(await own.pictures(from(at, source))).toEqual(pictures)
    expect(await own.load(from(at, source))).toBe(source)
  }
  expect(await own.pictures(from('p1', 'other')), 'nobody can say').toBeNull()
  await own.save('p1', 'code', {}, [])
  expect(await own.pictures(from('p1', 'code'))).toEqual([])
  await own.save('p3', TIGHT, {}, pictures)
  expect(kept.get('dev.achat.extension.p3')?.content).toEqual({source: TIGHT})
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
  expect(await read1({kept: '$2'})).toEqual({...ofRoom, kept: '$2'})
  for (const odd of [undefined, null, '', 7, ['$2']]) expect(await read1({kept: odd}), JSON.stringify(odd)).toEqual(ofRoom)
  expect(await read1({takes, kept: '$2', carried: null}), 'nothing of that is for one’s own').toEqual(extension({rooms: ['!a:x']}))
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

describe('code that’s too long for an entry', () => {
  const LONG = `/** @name Long */${'"'.repeat(30_000)}`
  const from = {at: 'p1', hash: createHash('sha256').update(LONG).digest('hex')}

  it('is a file that the server can’t read, and the entry leads to it', async () => {
    const {device, kept, server} = setUp()
    await device().save('p1', LONG)
    const [[, {state, content}]] = kept
    expect([state, Object.keys(content as object)]).toEqual(['sealed', ['file']])
    expect(JSON.stringify(content).length).toBeLessThan(1000)
    expect([...server.files.values()].map(file => Buffer.from(file).includes('@name'))).toEqual([false])
    const own = device()
    expect(await own.load(from)).toBe(LONG)
    expect(await own.isKept(from)).toBe(true)
    await expect(own.load({...from, hash: 'other'})).rejects.toThrow('doesn’t have its code yet')
  })

  it('is there or not by the server’s own word, and isn’t fetched to find that out', async () => {
    const {device, server} = setUp()
    const own = device()
    await own.save('p1', LONG)
    server.hasMedia.mockResolvedValueOnce(null)
    expect(await own.isKept(from), 'nobody knows').toBe(true)
    server.files.clear()
    expect(await own.isKept(from)).toBe(false)
    expect(server.getFile).not.toHaveBeenCalled()
    await expect(own.load(from)).rejects.toBeInstanceOf(Gone)
    await own.save('p1', LONG)
    expect([await own.isKept(from), await own.load(from)]).toEqual([true, LONG])
  })

  it('waits if it can’t be sealed, before anything goes out and also if that’s so only once it’s uploaded', async () => {
    const {device, server, setSealedData, about} = setUp()
    about.can_seal = false
    await expect(device().save('p1', LONG)).rejects.toThrow('recovery key')
    expect(server.putFile).not.toHaveBeenCalled()
    about.can_seal = true
    const {putFile} = server
    const put = putFile.getMockImplementation()!
    putFile.mockImplementationOnce(async file => {
      about.can_seal = false
      return put(file)
    })
    await expect(device().save('p1', LONG)).rejects.toThrow('recovery key')
    expect(setSealedData).not.toHaveBeenCalled()
  })

  it('isn’t taken for missing where nobody can read what’s there', async () => {
    const {device, kept, about} = setUp()
    const own = device()
    await own.save('p1', LONG)
    const from = {at: 'p1', hash: createHash('sha256').update(LONG).digest('hex')}
    const [[place, entry]] = kept
    kept.set(place, {state: 'locked', content: null})
    await expect(own.isKept(from)).rejects.toThrow('recovery key')
    kept.set(place, entry)
    about.can_seal = false
    await expect(own.isKept(from)).rejects.toThrow('recovery key')
  })

  it('is refused before anything goes out if it’s longer than achat takes', async () => {
    const {device, server, kept} = setUp()
    await expect(device().save('p1', 'x'.repeat(50_000_001))).rejects.toThrow('This is too large: 50.1 MB. The limit is 50 MB.')
    expect([server.putFile.mock.calls.length, kept.size]).toEqual([0, 0])
  })
})

it('knows of short code whether exactly that’s there', async () => {
  const {device, server} = setUp()
  const own = device()
  await own.save('p1', 'code')
  const hash = createHash('sha256').update('code').digest('hex')
  expect([await own.isKept({at: 'p1', hash}), await own.isKept({at: 'p1', hash: 'other'}), await own.isKept({at: 'p2', hash})]).toEqual([true, false, false])
  expect(server.hasMedia).not.toHaveBeenCalled()
})
