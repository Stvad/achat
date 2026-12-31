import {beforeEach, expect, it, onTestFinished, vi} from 'vitest'
import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {ChatCore} from './core'
import {remembered} from './core'
import {fakeEngine, item} from './engine.testing'
import {createJoinedLate} from './joinedLate'
import {toRoom} from './rooms'

const ME = '@me:x'
const OWN = 'own.bridge'
const NOW = 5000
beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
})
const said = (body: string, sender = `@bea:${OWN}`) => item(body, {sender, sender_name: 'Bea', is_own: false, timestamp: 100})
const joining = item('joined', {sender: ME, is_own: true, timestamp: NOW, content: {kind: 'membership', user_id: ME, change: 'invitation_accepted'}})
const locked = item('locked', {content: {kind: 'unable_to_decrypt'}})

const world = (inRoom: Record<string, TimelineItemView[]>, servers: string[] | null = [OWN]) => {
  const subscribe = vi.fn(async ({room_id: roomId}: {room_id: string}) => ({subscription: Object.keys(inRoom).indexOf(roomId) + 1, items: inRoom[roomId], read_marker: null}))
  const paginate = vi.fn(async (): Promise<object> => ({reached_end: true, added: false}))
  const unsubscribe = vi.fn(async () => null)
  const {engine, emit} = fakeEngine({timeline: {subscribe, paginate, unsubscribe}})
  const own = {servers}
  const summary = remembered(toRoom)
  const views = new Map<string, RoomListItemView>()
  const list = (latest: object = {}, more: object = {}) => Object.keys(inRoom).forEach(id => views.set(id, {
    room_id: id, display_name: 'Room', state: 'joined', direct_targets: [], tags: [], counts: {}, notification: {},
    latest_event: {sender: ME, own: true, sender_label: null, kind: 'text', body: '', timestamp: NOW, sending: false, event_id: '$joined', ...latest}, ...more,
  } as unknown as RoomListItemView))
  list()
  const begin = () => {
    const changed = vi.fn(() => void show())
    const late = createJoinedLate({engine, userId: ME, onDispose: () => {}} as unknown as ChatCore, {ownBridges: () => own.servers, changed})
    const show = (id = Object.keys(inRoom)[0]) => {
      const {preview, lastActivity} = late.addTo(views.get(id)!, summary(views.get(id)!))
      return [preview, lastActivity]
    }
    return {show, late, changed}
  }
  return {engine, begin, list, own, paginate, unsubscribe, subscribe, emit, views, summary}
}
const settle = () => vi.advanceTimersByTimeAsync(3000)

it('goes by the last thing said in a chat of one’s own bridge, and looks once', async () => {
  const {begin, list, subscribe, views, summary} = world({'!r:x': [said('hello'), joining]})
  const {show, late} = begin()
  expect(show()).toEqual(['', NOW])
  await settle()
  expect(show()).toEqual(['Bea: hello', 100])
  const view = views.get('!r:x')!
  expect(late.addTo(view, summary(view)), 'the same object, or the row is drawn again each time').toBe(late.addTo(view, summary(view)))
  for (let i = 0; i < 5; i++) {
    list({}, {topic: `${i}`})
    expect(show()).toEqual(['Bea: hello', 100])
    await settle()
  }
  expect(subscribe).toHaveBeenCalledTimes(1)
  list({event_id: '$new', own: false, body: 'new', timestamp: 6000})
  expect(show(), 'what comes later').toEqual(['new', 6000])
  expect(localStorage).toHaveLength(0)
  list({event_id: '$mine', body: 'mine', timestamp: 7000})
  show()
  await settle()
  expect([show(), subscribe.mock.calls.length], 'what this person writes').toEqual([['You: mine', 7000], 1])
})
it('names nobody in a chat of two', async () => {
  const {begin, list} = world({'!r:x': [said('hello'), joining]})
  list({}, {is_direct: true, direct_targets: [`@bea:${OWN}`]})
  const {show} = begin()
  show()
  await settle()
  expect(show()).toEqual(['hello', 100])
})
it.each<[string, TimelineItemView[], string[]]>([
  ['another room, which is new to who joins it', [said('hello', '@bea:else.where'), joining], [OWN]],
  ['somebody who has named no bridge', [said('hello'), joining], []],
  ['a call, which is news', [said('hello'), item('joined', {sender: ME, content: {kind: 'state', event_type: 'm.call'}})], [OWN]],
  ['a room in which nobody has said anything', [joining], [OWN]],
])('changes nothing for %s', async (_, items, servers) => {
  const {begin, subscribe} = world({'!r:x': items}, servers)
  const {show} = begin()
  show()
  await settle()
  expect(show()).toEqual(['', NOW])
  await vi.advanceTimersByTimeAsync(300_000)
  show()
  expect(subscribe.mock.calls.length).toBe(servers.length ? 1 : 0)
  expect(localStorage).toHaveLength(0)
})
it('keeps nothing about a chat that isn’t from one’s own bridge, not even until the list is drawn again', async () => {
  const {engine, views, summary} = world({'!r:x': [said('hello', '@bea:else.where'), joining]})
  const changed = vi.fn()
  const late = createJoinedLate({engine, userId: ME, onDispose: () => {}} as unknown as ChatCore, {ownBridges: () => [OWN], changed})
  late.addTo(views.get('!r:x')!, summary(views.get('!r:x')!))
  await settle()
  expect(changed, 'it has looked').toHaveBeenCalled()
  expect(localStorage).toHaveLength(0)
})

it('has the right place at once after the next start, also before it’s known which bridges are one’s own', async () => {
  const {begin, own, subscribe} = world({'!r:x': [said('hello'), joining]})
  const first = begin()
  first.show()
  await settle()
  own.servers = null
  const {show} = begin()
  expect([show(), show()], 'however often it’s asked').toEqual([['', 100], ['', 100]])
  await settle()
  expect(subscribe, 'and until then it doesn’t look').toHaveBeenCalledTimes(1)
  own.servers = [OWN]
  show()
  await settle()
  expect(show()).toEqual(['Bea: hello', 100])
  own.servers = []
  expect(show(), 'taken off the list').toEqual(['', NOW])
  own.servers = ['another.bridge']
  expect(show()).toEqual(['', NOW])
  own.servers = null
  expect(begin().show(), 'nothing is kept of it').toEqual(['', NOW])
})
it('looks again a few times if nothing can be read yet, and with the next connection', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const room = [locked, joining]
  const {begin, subscribe, emit} = world({'!r:x': room})
  const {show} = begin()
  show()
  await vi.advanceTimersByTimeAsync(600_000)
  expect(subscribe).toHaveBeenCalledTimes(3)
  room[0] = said('hello')
  emit({type: 'sync_status', state: 'live'})
  await settle()
  expect(show()).toEqual(['Bea: hello', 100])
})
it('shows what can be read, and what came after it once that can be read, too', async () => {
  const room = [said('hello'), locked, joining]
  const {begin, subscribe} = world({'!r:x': room})
  const {show} = begin()
  show()
  await settle()
  expect(show()).toEqual(['Bea: hello', 100])
  room[1] = said('are you there?')
  const answer = subscribe.getMockImplementation()!
  subscribe.mockImplementation(async given => {
    await new Promise(resolve => setTimeout(resolve, 1000))
    return answer(given)
  })
  await vi.advanceTimersByTimeAsync(2500)
  expect([show(), subscribe.mock.calls.length], 'while it looks again').toEqual([['Bea: hello', 100], 2])
  await vi.advanceTimersByTimeAsync(2000)
  expect(show()).toEqual(['Bea: are you there?', 100])
})
it('ends a look that gets no answer, and leaves nothing open', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {begin, paginate, unsubscribe, subscribe} = world({'!r:x': [joining]})
  paginate.mockImplementation(() => new Promise(() => {}))
  begin().show()
  await vi.advanceTimersByTimeAsync(600_000)
  expect([subscribe.mock.calls.length, unsubscribe.mock.calls.length]).toEqual([3, 3])
  expect(vi.getTimerCount(), 'nothing goes on in the background').toBe(0)
})
it('looks at two at a time', async () => {
  const {begin, subscribe} = world(Object.fromEntries(Array.from({length: 40}, (_, i) => [`!${i}:x`, [said('hello'), joining]])))
  let [open, most] = [0, 0]
  const answer = subscribe.getMockImplementation()!
  subscribe.mockImplementation(async given => {
    most = Math.max(most, ++open)
    await new Promise(resolve => setTimeout(resolve, 100))
    open--
    return answer(given)
  })
  const {show} = begin()
  for (let i = 0; i < 40; i++) show(`!${i}:x`)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(show('!39:x')).toEqual(['Bea: hello', 100])
  expect(most).toBe(2)
})
