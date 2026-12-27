import {expect, it, vi} from 'vitest'
import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import {remembered, type ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createLastSaid} from './lastSaid'
import {toRoom} from './rooms'

const ROOM = '!r:x'
const inThread = {rel_type: 'm.thread', event_id: '$start'}
/** An event as it's stored. Its id is its text with a `$`. */
const said = (body: string, content: object = {}) => ({event_id: `$${body}`, type: 'm.room.message', sender: '@b:x', content: {msgtype: 'm.text', body, ...content}})
const step = (body: string) => said(body, {msgtype: 'm.notice', 'm.relates_to': inThread})

/** `stored` is what the device has of the room, the oldest first. `older` comes only from the server. */
const world = (stored: ReturnType<typeof said>[], older: ReturnType<typeof said>[] = []) => {
  const texts = new Map<string, string>()
  const toItem = ({event_id, sender, content}: ReturnType<typeof said>, i = 0) => item(event_id.slice(1), {
    is_own: sender === '@me:x',
    timestamp: 100 + i, thread_root: 'm.relates_to' in content ? '$start' : null,
    content: !content.msgtype ? {kind: 'redacted'} : {kind: 'message', msgtype: content.msgtype.slice(2), body: texts.get(event_id) ?? content.body, html: '', edited: false},
  })
  /** What the server has sent of `older`. */
  const loaded: typeof stored = []
  const events = vi.fn(async ({limit}: {limit: number}) => stored.toReversed().slice(0, limit))
  const eventItems = vi.fn(async ({event_ids: ids}: {event_ids: string[]}): Promise<TimelineItemView[]> => [...loaded, ...stored].filter(({event_id}) => ids.includes(event_id)).map(event => toItem(event, stored.indexOf(event))))
  const paginate = vi.fn(async () => {
    loaded.push(...older)
    emit({type: 'timeline_diff', subscription: 1, diffs: older.splice(0).toReversed().map(event => ({op: 'push_front', value: toItem(event)}))})
    return {reached_end: true, added: true}
  })
  const unsubscribe = vi.fn(async () => null)
  const {engine, emit} = fakeEngine({timeline: {
    events, eventItems, paginate, unsubscribe,
    subscribe: async () => ({subscription: 1, items: [...loaded, ...stored].map(toItem), read_marker: null}),
  }})
  const changed = vi.fn()
  const lastSaid = createLastSaid({engine, userId: '@me:x'} as unknown as ChatCore, changed)
  let view: RoomListItemView
  const summary = remembered(toRoom)
  const show = () => lastSaid.addTo(view, summary(view))
  /** The engine lists the room anew, by default with the last message that's stored. */
  const list = (latest: object = {}) => {
    const last = stored.at(-1) ?? said('')
    view = {
      room_id: ROOM, display_name: 'Room', state: 'joined', direct_targets: [], tags: [], counts: {}, notification: {},
      latest_event: {sender: last.sender, own: false, sender_label: 'Bea', kind: 'text', body: last.content.body, timestamp: 1000 + stored.length, sending: false, event_id: last.event_id, ...latest},
    } as unknown as RoomListItemView
    return show()
  }
  const settled = async (latest?: object) => {
    list(latest)
    for (let round = 0; round < 3; round++) {
      await new Promise(resolve => setTimeout(resolve))
      show() // as the interface does when it hears of a change
    }
    return show().preview
  }
  return {stored, loaded, texts, events, eventItems, paginate, unsubscribe, changed, emit, list, show, settled}
}

it('goes by the last thing said, not by what a program says in passing in a thread', async () => {
  const {list, show, settled, changed} = world([said('hello'), said('what now?'), step('reading'), step('testing')])
  expect(await settled()).toBe('Bea: what now?')
  expect(changed, 'or nobody looks').toHaveBeenCalledTimes(1)
  expect(show()).toMatchObject({lastActivity: 101})
  expect(show(), 'the same object, or the row is drawn again each time').toBe(show())
  expect(list().preview, 'the engine lists the room anew').toBe('Bea: what now?')
})

it('leaves everything else as the engine has it, at the price of one stored message', async () => {
  for (const last of [said('hello'), said('answer', {'m.relates_to': inThread}), said('added an extension', {msgtype: 'm.notice'})]) {
    const {settled, events, eventItems, changed} = world([said('before'), last])
    expect(await settled()).toBe(`Bea: ${last.content.body}`)
    await settled()
    expect([events.mock.calls.map(([{limit}]) => limit), eventItems.mock.calls, changed.mock.calls]).toEqual([[1], [], []])
    for (const latest of [{own: true, event_id: '$mine'}, {kind: 'image', event_id: '$photo'}, {event_id: null, sending: true}]) await settled(latest)
    expect(events).toHaveBeenCalledTimes(1)
  }
})

it('stays as it was while it finds out, so that a room doesn’t jump up with every step', async () => {
  const {stored, settled, list, show, changed} = world([said('hello')])
  await settled()
  stored.push(step('reading'))
  expect(list().preview).toBe('Bea: hello')
  await settled()
  expect(show().preview).toBe('Bea: hello')
  stored.push(said('the result', {'m.relates_to': inThread}))
  changed.mockClear()
  expect(await settled()).toBe('Bea: the result')
  expect(changed).toHaveBeenCalledTimes(1)
})

it('tells the interface once it may show the first message in an empty room', async () => {
  const {stored, list, show, settled, changed} = world([])
  list({kind: 'text', body: '', event_id: null})
  stored.push(said('hello'))
  list()
  await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
  expect(show().preview).toBe('Bea: hello')
  await settled()
  expect(changed).toHaveBeenCalledTimes(1)
})

it('finds what somebody said between two steps', async () => {
  const {stored, settled} = world([said('hello'), step('reading')])
  await settled()
  stored.push(said('wait'), step('testing'))
  expect(await settled()).toBe('Bea: wait')
})

it('skips what the list never shows, whatever its sender made of it', async () => {
  const odd = [{msgtype: 'm.key.verification.request'}, {'m.relates_to': {rel_type: 'm.replace', event_id: '$hello'}}, {msgtype: undefined}, {msgtype: 5}]
  const {settled} = world([said('hello'), ...odd.map((content, i) => said(`odd ${i}`, content)), {...said('nothing'), content: null as never}, step('reading')])
  expect(await settled()).toBe('Bea: hello')
})

it('goes by what this person said with another app, whatever kind that is', async () => {
  const {settled} = world([said('hello'), {...step('noted'), sender: '@me:x'}, step('reading')])
  expect(await settled()).toBe('You: noted')
})

it('shows an edit of it, and no longer what was deleted', async () => {
  const {stored, texts, settled} = world([said('hello'), said('what now?'), step('reading')])
  await settled()
  texts.set('$what now?', 'what next?')
  expect(await settled()).toBe('Bea: what next?')
  stored[1].content = {} as never
  expect(await settled()).toBe('Bea: hello')
})

it('asks the server for older messages when the device has only steps, once for all that follow', async () => {
  const {stored, loaded, settled, paginate, unsubscribe} = world([step('reading'), step('testing')], [said('hello'), said('what now?'), step('starting')])
  expect(await settled()).toBe('Bea: what now?')
  stored.push(step('writing'))
  expect(await settled()).toBe('Bea: what now?')
  expect(paginate).toHaveBeenCalledTimes(1)
  expect(unsubscribe, 'the room doesn’t stay open').toHaveBeenCalledTimes(1)
  loaded[1].content = {} as never // it was deleted
  expect(await settled()).toBe('Bea: hello')
})

it('shows the step when nothing else can be found, and tries again once there’s a connection', async () => {
  const {settled, paginate, emit, changed} = world([step('reading')], [said('hello')])
  const {promise, reject} = Promise.withResolvers<never>()
  paginate.mockReturnValueOnce(promise)
  promise.catch(() => {})
  await settled()
  reject(new Error('offline'))
  expect(await settled()).toBe('Bea: reading')
  expect(await settled(), 'it isn’t asked again at once').toBe('Bea: reading')
  expect(paginate).toHaveBeenCalledTimes(1)
  changed.mockClear()
  emit({type: 'sync_status', state: 'live'})
  expect(changed).toHaveBeenCalled()
  expect(await settled()).toBe('Bea: hello')
})
