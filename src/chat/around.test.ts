import {describe, expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi} from './api'
import {createCentres, summaryAround} from './around'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'

const ROOM = '!r:x'
const missing = () => new EngineError('request', JSON.stringify({code: 'failed', report: {frames: [{message: 'the event could not be found'}]}}))
const http = (status: number | null, code: string) => new EngineError('request', JSON.stringify({code, report: {frames: [], http: {status, errcode: null}}}))
const offline = () => http(null, 'unavailable')

/** A room that has loaded only its newest message, and what the server has around others. */
const setUp = (around: Record<string, () => TimelineItemView[]>, {usual = [item('new')], older = [] as TimelineItemView[]} = {}) => {
  let subscription = 0
  const lists = new Map<number, string | null>()
  const calls = {
    subscribe: vi.fn(async ({focus}: {focus?: {event_id: string}}) => {
      const at = focus?.event_id ?? null
      const items = at === null ? usual : (around[at] ?? (() => { throw missing() }))()
      lists.set(++subscription, at)
      return {subscription, items, aggregations: []}
    }),
    paginate: vi.fn(async ({subscription}: {subscription: number}) => {
      emit({type: 'timeline_diff', subscription, diffs: older.map(value => ({op: 'push_front', value}))})
      return {reached_end: true, added: older.length > 0}
    }),
    markRead: vi.fn(async () => {}),
    listThreads: vi.fn(async () => ({roots: [], next_batch: null})),
    events: vi.fn<(about: {event_type: string}) => Promise<unknown[]>>(async () => []),
    roomEventRelations: vi.fn<(about: {event_id: string}) => Promise<{chunk: unknown[]; next_batch: null}>>(async () => ({chunk: [], next_batch: null})),
  }
  const {engine, emit, tellOfReceipts} = fakeEngine({
    account: {setReadReceipts: async () => {}, data: async () => null},
    timeline: {subscribeRoomList: async () => ({subscription: 0}), unsubscribe: async () => {}, unreadDiagnostics: async () => ({main: {}, threads: []}), ...calls},
    messages: calls,
    widgets: {setWidgetFeed: async () => {}},
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  const tell = (at: string | null, ...diffs: object[]) => {
    const [found] = [...lists].findLast(([, where]) => where === at)!
    emit({type: 'timeline_diff', subscription: found, diffs})
  }
  const focused = () => calls.subscribe.mock.calls.flatMap(([{focus}]) => focus?.event_id ?? [])
  const bodies = (from: ChatApi = chat) => from.messages(ROOM).map(({body}) => body)
  return {chat, calls, tell, focused, bodies, tellOfReceipts}
}
const old = () => [item('1'), item('2'), item('3')]

describe('finding a message', () => {
  it('stays in the usual chat for one that’s loaded', async () => {
    const {chat, focused} = setUp({})
    expect(await chat.history.find(ROOM, '$new')).toEqual({id: 'new', around: null})
    expect(focused()).toEqual([])
  })

  it('shows an old one with those around it, and not the ones in between', async () => {
    const {chat, calls, bodies} = setUp({$2: old})
    const {id, around} = await chat.history.find(ROOM, '$2')
    expect(around).toBe('$2')
    const there = chat.around.in(ROOM, '$2')
    expect(there).toBe(chat.around.in(ROOM, '$2'))
    expect(bodies(there)).toEqual(['1', '2', '3'])
    expect(there.messages(ROOM).map(({id}) => id)[1]).toBe(id)
    expect(id, 'the engine numbers each list from the start').not.toBe('2')
    expect(bodies()).toEqual(['new'])
    expect(calls.paginate).not.toHaveBeenCalled()
  })

  it('says who has read up to there, and not where somebody only reacted: they can have read on since', async () => {
    const {chat, tellOfReceipts} = setUp({$2: () => [item('1', {reactions: [{key: '❤️', senders: ['@d:x']}]}), item('2'), item('3')]})
    await chat.history.find(ROOM, '$2')
    tellOfReceipts([{roomId: ROOM, personId: '@c:x', eventId: '$2', at: 5, threadId: null, isForAll: false}])
    expect(chat.around.in(ROOM, '$2').messages(ROOM).map(({seenBy}) => seenBy)).toEqual([[], [{id: '@c:x', at: 5}], []])
  })

  it('looks where one is first, then among the newest, and only then elsewhere', async () => {
    const {chat, focused} = setUp({$2: old, $9: () => [item('9')]})
    await chat.history.find(ROOM, '$2')
    const there = chat.around.in(ROOM, '$2')
    expect(await there.history.find(ROOM, '$3')).toMatchObject({around: '$2'})
    expect(await there.history.find(ROOM, '$new')).toEqual({id: 'new', around: null})
    expect(focused()).toEqual(['$2'])
    expect(await there.history.find(ROOM, '$9')).toMatchObject({around: '$9'})
  })

  it('says so at once when it’s gone, without loading everything there is', async () => {
    const {chat, calls} = setUp({$gone: () => [item('1'), item('gone', {content: {kind: 'redacted'}})], $reply: () => [item('reply', {thread_root: '$root'})], $reaction: old})
    for (const eventId of ['$never', '$gone', '$reply', '$reaction']) await expect(chat.history.find(ROOM, eventId), eventId).rejects.toThrow('isn’t there')
    await expect(chat.around.in(ROOM, '$gone').history.find(ROOM, '$gone')).rejects.toThrow('isn’t there')
    expect(calls.paginate).not.toHaveBeenCalled()
  })

  it('waits when the server was asked too much, instead of asking for everything in between', async () => {
    const refused = (retry_after_ms: number) => new EngineError('request', JSON.stringify({code: 'rate_limited', retry_after_ms}))
    let isFirst = true
    const {chat, calls} = setUp({$2: () => {
      if (!isFirst) return old()
      isFirst = false
      throw refused(10)
    }, $slow: () => { throw refused(60_000) }})
    expect(await chat.history.find(ROOM, '$2')).toMatchObject({around: '$2'})
    await expect(chat.history.find(ROOM, '$slow')).rejects.toThrow('rate_limited')
    expect(calls.paginate).not.toHaveBeenCalled()
  })

  it('doesn’t go through everything in between when the server has a fault, nor take the message for gone', async () => {
    for (const code of ['failed', 'unavailable']) {
      const {chat, calls} = setUp({$2: () => { throw http(500, code) }}, {older: [item('1')]})
      await expect(chat.history.find(ROOM, '$2'), code).rejects.not.toThrow('isn’t there')
      expect(calls.paginate).not.toHaveBeenCalled()
    }
  })

  it('goes back through what’s saved when the server can’t be asked, also from an older place', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {chat} = setUp({$1: () => { throw offline() }}, {older: [item('1')]})
    expect(await chat.around.in(ROOM, '$1').history.find(ROOM, '$1')).toEqual({id: '1', around: null})
    vi.restoreAllMocks()
  })
})

describe('an older place', () => {
  it('counts nothing as read, and has no new messages', async () => {
    const {chat, calls, tell, bodies} = setUp({$2: old})
    await chat.history.find(ROOM, '$2')
    const there = chat.around.in(ROOM, '$2')
    await there.reading.markRead(ROOM)
    await there.reading.markRead(ROOM, there.messages(ROOM)[1])
    expect(calls.markRead).not.toHaveBeenCalled()
    expect(there.reading.missed(ROOM)).toBeNull()
    expect(await there.reading.firstUnread(ROOM)).toBeNull()
    tell(null, {op: 'push_back', value: item('newer')})
    expect(bodies()).toEqual(['new', 'newer'])
    expect(bodies(there)).toEqual(['1', '2', '3'])
  })

  it('keeps the newest up to date meanwhile, and isn’t taken for them', async () => {
    const {chat, calls} = setUp({$2: old})
    const there = chat.around.in(ROOM, '$2')
    there.messages(ROOM)
    await there.history.find(ROOM, '$2')
    expect(calls.subscribe.mock.calls.map(([{focus}]) => focus?.event_id ?? null).toSorted()).toEqual(['$2', null])
    expect(there.messages(ROOM)).toHaveLength(3)
    expect(calls.listThreads, 'news in threads is counted from the newest').not.toHaveBeenCalled()
    chat.messages(ROOM)
    expect(calls.listThreads).toHaveBeenCalledOnce()
  })

  it('shows reactions that came long after its messages, and asks for them only while somebody looks', async () => {
    const {chat, calls} = setUp({$2: old, $5: () => [item('4'), item('5')]})
    calls.roomEventRelations.mockImplementation(async ({event_id: id}) => ({next_batch: null, chunk: id === '$2'
      ? [{event_id: '$r', type: 'm.reaction', sender: '@b:x', content: {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key: '🎉'}}}] : []}))
    const asked = () => calls.roomEventRelations.mock.calls.map(([{event_id: id}]) => id)
    await chat.history.find(ROOM, '$2')
    await chat.history.find(ROOM, '$5')
    const there = chat.around.in(ROOM, '$2')
    await new Promise(resolve => setTimeout(resolve))
    expect(asked()).toEqual([])
    const [end, other] = [there.subscribe(() => {}), there.subscribe(() => {})]
    end()
    end()
    await vi.waitFor(() => expect(there.messages(ROOM).map(({reactions}) => reactions.map(({key}) => key))).toEqual([[], ['🎉'], []]))
    await vi.waitFor(() => expect(asked().toSorted()).toEqual(['$1', '$2', '$3']))
    other()
    chat.around.in(ROOM, '$5').subscribe(() => {})()
    await new Promise(resolve => setTimeout(resolve))
    expect(asked(), 'left at once').toHaveLength(3)
  })

  it('asks for them also when the place only opened the second time', async () => {
    let isFirst = true
    const {chat, calls} = setUp({$2: () => {
      if (!isFirst) return old()
      isFirst = false
      throw offline()
    }})
    const there = chat.around.in(ROOM, '$2')
    there.subscribe(() => {})
    await new Promise(resolve => setTimeout(resolve))
    await there.history.find(ROOM, '$2')
    await vi.waitFor(() => expect(calls.roomEventRelations).toHaveBeenCalledTimes(3))
  })

  it('has the calls from its time, with who called, and not those that came later', async () => {
    const by = {sender: '@bea:x', sender_name: 'Bea'}
    const {chat, calls} = setUp({$2: () => [item('1', {timestamp: 10}), item('2', {timestamp: 20}), item('3', {timestamp: 30})]}, {usual: [item('new', {timestamp: 100, ...by})]})
    const ring = (id: string, at: number) => ({event_id: id, sender: '@bea:x', origin_server_ts: at, content: {notification_type: 'ring'}})
    calls.events.mockImplementation(async ({event_type}) => (event_type === 'm.rtc.notification' ? [ring('$then', 25), ring('$later', 90), ring('$before', 5)] : []))
    await chat.history.find(ROOM, '$2')
    chat.messages(ROOM)
    const there = chat.around.in(ROOM, '$2')
    await vi.waitFor(() => expect(there.happenings(ROOM)).toMatchObject([{after: there.messages(ROOM)[1].id}]))
    expect(JSON.stringify(there.happenings(ROOM))).toContain('Bea')
  })

  it('shows changes as they come', async () => {
    const {chat, tell, bodies} = setUp({$2: old})
    await chat.history.find(ROOM, '$2')
    const there = chat.around.in(ROOM, '$2')
    tell('$2', {op: 'set', index: 0, value: item('1', {content: {kind: 'redacted'}})}, {op: 'set', index: 2, value: item('3', {content: {kind: 'message', msgtype: 'text', body: 'better', edited: true}})})
    expect(bodies(there)).toEqual(['2', 'better'])
  })

  it('knows who came there, and after which message', async () => {
    const came = item('came', {row: 'event', content: {kind: 'membership', user_id: '@bea:x', change: 'joined', display_name: 'Bea', reason: null}, sender: '@bea:x'} as never)
    const {chat} = setUp({$2: () => [item('1'), item('2'), came, item('3')]})
    await chat.history.find(ROOM, '$2')
    const there = chat.around.in(ROOM, '$2')
    expect(there.happenings(ROOM)).toMatchObject([{kind: 'joined', after: there.messages(ROOM)[1].id}])
    expect(chat.happenings(ROOM)).toEqual([])
  })

  it('knows the threads begun there, also from what the server said of them', async () => {
    const reply = item('reply', {thread_root: '$2', timestamp: 90})
    const {chat} = setUp({$2: () => [item('1'), item('2', {thread_summary: {num_replies: 4, latest_timestamp: 50}})]}, {usual: [item('new'), reply]})
    await chat.history.find(ROOM, '$2')
    chat.messages(ROOM)
    expect(chat.around.in(ROOM, '$2').messages(ROOM).map(({thread}) => thread && [thread.replies, thread.lastAt])).toEqual([null, [5, 90]])
  })

  it('is only that room’s', async () => {
    const {chat} = setUp({$2: old})
    const there = chat.around.in(ROOM, '$2')
    expect(there.around.here).toBe('$2')
    expect(there.threads.in(ROOM, '$2').around.here).toBeNull()
    expect(there.messages('!other:x')).toBe(chat.messages('!other:x'))
  })
})

describe('what to open to see a message', () => {
  it('is another one near it when it was open before, because the engine shows that one as it was', () => {
    const centres = createCentres()
    expect(centres.take('$c')).toBe('$c')
    centres.learn('$c', [item('a'), item('b', {thread_root: '$x'}), item('locked', {content: {kind: 'unable_to_decrypt'}}), item('c'), item('d', {content: {kind: 'redacted'}}), {...item('divider'), event_id: null}, item('e')])
    expect(centres.take('$c')).toBe('$a')
    expect(centres.take('$a'), 'this one was used too').toBe('$a')
    expect(centres.take('$c')).toBe('$e')
  })

  it('is the same one again when it couldn’t be opened', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const places = Object.fromEntries(['$2', '$3', '$4', '$5', '$6', '$7'].map(id => [id, () => [item('0'), item('1'), item(id.slice(1))]]))
    let isOffline = true
    const {chat, focused} = setUp({...places, $1: () => {
      if (isOffline) throw offline()
      return [item('1'), item('2')]
    }}, {older: [item('2')]})
    for (const id of Object.keys(places)) await chat.history.find(ROOM, id)
    const there = chat.around.in(ROOM, '$2')
    await there.history.find(ROOM, '$2')
    isOffline = false
    await there.history.find(ROOM, '$2')
    expect(focused().slice(-2)).toEqual(['$1', '$1'])
    vi.restoreAllMocks()
  })

  it('is asked for anew once a place was closed because many others were opened', async () => {
    const places = Object.fromEntries(['$2', '$3', '$4', '$5', '$6', '$7'].map(id => [id, () => [item('1'), item(id.slice(1))]]))
    const {chat, focused} = setUp({...places, $1: () => [item('1'), item('2')]})
    for (const id of Object.keys(places)) await chat.history.find(ROOM, id)
    expect(await chat.history.find(ROOM, '$2')).toMatchObject({around: '$2'})
    expect(focused().at(-1)).toBe('$1')
  })
})

it('counts the replies the server knew, and those that came since', () => {
  const root = item('root', {thread_summary: {num_replies: 2, latest_timestamp: 10}})
  const counted = item('counted', {timestamp: 10})
  expect(summaryAround(root, [counted], {unread: 1, mayBeFewer: true})).toMatchObject({replies: 2, lastAt: 10, unread: 1, mayBeFewer: true})
  expect(summaryAround(root, [counted, item('since', {timestamp: 11})], {unread: 1, mayBeFewer: false})).toMatchObject({replies: 3, lastAt: 11})
  expect(summaryAround(item('root'), [], {unread: 0, mayBeFewer: false})).toBeNull()
  expect(summaryAround(item('root'), [counted], {unread: 0, mayBeFewer: false})).toMatchObject({replies: 1, lastAt: 10})
})
