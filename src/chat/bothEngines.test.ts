import {describe, expect, it, onTestFinished, vi} from 'vitest'
import {EngineError, type Engine} from '@/engine/engine'
import type {InboxItemView, TimelineItemView} from '@/engine/generated/protocol'
import {createNotified, listThreads} from './bothEngines'
import {fakeNextEngine} from './bothEngines.testing'
import {fakeEngine, item, tooOften} from './engine.testing'

const ROOM = '!r:x'
const engines = [['asked for', fakeEngine], ['followed', fakeNextEngine]] as const
const idsOf = (roots: readonly TimelineItemView[]) => roots.map(({event_id}) => event_id)
const notified = (id: string, over: object = {}) => ({event_id: id, room_id: ROOM, thread_root: null, ts: 1, sender: '@b:x', highlight: false, read: false, ...over}) as unknown as InboxItemView

describe.each(engines)('where they’re %s', (_, engineOf) => {
  const pages = (given: Record<string, {ids: string[]; next: string | null}>) => async ({from}: {from: string | null}) => {
    const {ids, next} = given[from ?? 'first']
    return {roots: ids.map(id => item(id)), next_batch: next}
  }

  it('reads the threads of a room page by page, each of them once', async () => {
    const {engine} = engineOf({timeline: {listThreads: pages({first: {ids: ['a', 'b'], next: 'two'}, two: {ids: ['c'], next: 'three'}, three: {ids: ['d'], next: null}})}})
    const first = await listThreads(engine, ROOM)
    expect(idsOf(first.roots)).toEqual(['$a', '$b'])
    const second = await first.more!()
    expect(idsOf(second.roots)).toEqual(['$c'])
    const third = await second.more!()
    expect([idsOf(third.roots), third.more]).toEqual([['$d'], null])
  })

  it('goes on after a first page without any', async () => {
    const {engine} = engineOf({timeline: {listThreads: pages({first: {ids: [], next: 'two'}, two: {ids: ['a'], next: null}})}})
    expect(idsOf((await (await listThreads(engine, ROOM)).more!()).roots)).toEqual(['$a'])
  })

  it('comes to an end with a server that always says there’s more', async () => {
    const {engine} = engineOf({timeline: {listThreads: pages({first: {ids: ['a'], next: 'same'}, same: {ids: ['a'], next: 'same'}})}})
    expect((await (await listThreads(engine, ROOM)).more!()).more).toBeNull()
  })

  it('says why the server lists none, and can be asked again, also for a further page', async () => {
    const list = pages({first: {ids: ['a'], next: 'two'}, two: {ids: ['b'], next: null}})
    let refused: string | null | undefined = null
    const {engine} = engineOf({timeline: {listThreads: async (params: {from: string | null}) => {
      if (params.from === refused) throw tooOften(5000)
      return list(params)
    }}})
    await expect(listThreads(engine, ROOM)).rejects.toMatchObject({retryAfterMs: 5000})
    refused = 'two'
    const first = await listThreads(engine, ROOM)
    await expect(first.more!()).rejects.toThrow(EngineError)
    refused = undefined
    expect(idsOf((await first.more!()).roots)).toEqual(['$b'])
  })

  const follow = (engine: Engine) => {
    const endings: (() => void)[] = []
    const stop = () => endings.splice(0).forEach(end => end())
    onTestFinished(stop)
    return {...createNotified({engine, onDispose: act => void endings.push(act)}), stop}
  }

  it('gives what notified in threads, and the newest hundred in a room', async () => {
    const [inThread, elsewhere] = [notified('$reply', {thread_root: '$root'}), notified('$far', {room_id: '!other:x'})]
    const many = Array.from({length: 120}, (_, i) => notified(`$${i}`))
    const inbox = async ({filter, room_id: roomId, limit = Infinity}: {filter: string; room_id?: string; limit?: number}) =>
      ({items: [inThread, elsewhere, ...many].filter(one => (filter === 'all' || one.thread_root) && (!roomId || one.room_id === roomId)).slice(0, limit)})
    const {inThreads, inRoom} = follow(engineOf({notifications: {inbox}}).engine)
    expect(new Set((await inThreads()).map(({event_id: id}) => id))).toEqual(new Set(['$reply']))
    expect(await inRoom(ROOM)).toEqual([inThread, ...many].slice(0, 100))
    expect(await inRoom('!other:x')).toEqual([elsewhere])
  })

  it('tells of something new, which it has by then, until it’s ended', async () => {
    const items: InboxItemView[] = []
    const {engine, emit} = engineOf({notifications: {inbox: async () => ({items: [...items]})}})
    const {inRoom, onChange, stop} = follow(engine)
    expect(await inRoom(ROOM)).toEqual([])
    const heard = vi.fn(() => inRoom(ROOM))
    onChange(heard)
    items.push(notified('$new'))
    emit({type: 'inbox_changed'})
    await vi.waitFor(() => expect(heard).toHaveBeenCalledOnce())
    expect(await heard.mock.results[0].value).toEqual(items)
    stop()
    items.push(notified('$newer'))
    emit({type: 'inbox_changed'})
    await new Promise(resolve => setTimeout(resolve))
    expect(heard).toHaveBeenCalledOnce()
  })
})

describe('in the engine where they’re followed', () => {
  const listing = {loading: false, failed: false, has_more: false}
  const status = {has_more: false, checking: false, checked: true, failed: false}

  it('leaves no list of threads open, whether that worked or not', async () => {
    let isBroken = false
    const {engine, open} = fakeNextEngine({timeline: {listThreads: async ({from}: {from: string | null}) => {
      if (isBroken) throw new Error('busy')
      return {roots: [item(from ?? 'first')], next_batch: from === null ? 'two' : null}
    }}})
    const first = await listThreads(engine, ROOM)
    await first.more!()
    isBroken = true
    await expect(first.more!()).rejects.toThrow('busy')
    await vi.waitFor(() => expect(open.size).toBe(0))
  })

  it.each([['reads the threads when the second try works', 2], ['gives up when the second try fails too', Infinity]])('%s', async (_, failures) => {
    let asked = 0
    const {engine} = fakeEngine({timeline: {
      subscribeThreads: async () => (++asked < failures ? {subscription: asked, roots: [], status: {...listing, failed: true}} : {subscription: asked, roots: [item('a')], status: listing}),
      loadThreads: async () => null, unsubscribe: async () => null,
    }})
    const listed = listThreads(engine, ROOM)
    if (failures === 2) expect(idsOf((await listed).roots)).toEqual(['$a'])
    else await expect(listed).rejects.toThrow('doesn’t list')
    expect(asked).toBe(2)
  })

  it('follows what notified once, for all that’s asked', async () => {
    const {engine, open} = fakeNextEngine({})
    const ends: (() => void)[] = []
    const {inThreads, inRoom} = createNotified({engine, onDispose: act => void ends.push(act)})
    await Promise.all([inThreads(), inRoom(ROOM), inRoom('!other:x')])
    expect(open.size).toBe(1)
    ends.forEach(end => end())
    await vi.waitFor(() => expect(open.size).toBe(0))
  })

  /** An engine whose answers and events are given one by one. */
  const byHand = () => {
    const subscribeInbox = vi.fn<() => Promise<object>>()
    const {engine, emit} = fakeEngine({notifications: {subscribeInbox}, timeline: {unsubscribe: async () => null}})
    const heard = vi.fn()
    const all = createNotified({engine, onDispose: () => {}})
    all.onChange(heard)
    const tell = (diffs: object[], over: object = {}) => emit({type: 'inbox_view_diff', subscription: 7, diffs, status: {...status, ...over}})
    return {...all, subscribeInbox, heard, tell}
  }

  it('doesn’t take what it couldn’t read for nothing, and tells once it could', async () => {
    const {inRoom, subscribeInbox, heard, tell} = byHand()
    subscribeInbox.mockResolvedValue({subscription: 7, items: [], status: {...status, failed: true}})
    await expect(inRoom(ROOM)).rejects.toThrow('couldn’t read')
    tell([], {failed: true, checking: true})
    expect(heard).not.toHaveBeenCalled()
    tell([])
    expect(heard).toHaveBeenCalledOnce()
    expect(await inRoom(ROOM)).toEqual([])
  })

  it('goes on with what it has when only the server couldn’t be asked for older ones', async () => {
    const {inRoom, subscribeInbox, heard, tell} = byHand()
    subscribeInbox.mockResolvedValue({subscription: 7, items: [notified('$one')], status: {...status, checking: true}})
    await inRoom(ROOM)
    tell([], {failed: true})
    expect(heard, 'nothing is new').not.toHaveBeenCalled()
    expect(await inRoom(ROOM)).toEqual([notified('$one')])
    tell([{op: 'push_front', value: notified('$two')}], {failed: true})
    expect(heard).toHaveBeenCalledOnce()
    expect(await inRoom(ROOM)).toEqual([notified('$two'), notified('$one')])
  })

  it('begins anew when it couldn’t begin', async () => {
    const {inRoom, subscribeInbox} = byHand()
    subscribeInbox.mockRejectedValueOnce(new Error('not yet')).mockResolvedValue({subscription: 7, items: [notified('$one')], status})
    await expect(inRoom(ROOM)).rejects.toThrow('not yet')
    expect(await inRoom(ROOM)).toEqual([notified('$one')])
    expect(subscribeInbox).toHaveBeenCalledTimes(2)
  })
})
