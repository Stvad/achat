import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine, offline, refusal} from './engine.testing'
import {createValues} from './values'

const ROOM = '!r:x'
const [ME, BEA, CEM] = ['@me:x', '@bea:x', '@cem:x']
type Said = Record<string, Record<string, unknown>>
const event = (sender: string, values: Said, over: object = {}) => ({type: 'dev.achat.value', sender, room_id: ROOM, content: {values: Object.fromEntries(Object.entries(values).map(([name, byPerson]) => [name, Object.fromEntries(Object.entries(byPerson).map(([id, value]) => [id, JSON.stringify(value)]))]))}, ...over})

const open = (there: unknown[] = []) => {
  const calls = {
    roomEventRelations: vi.fn(async (): Promise<{chunk: unknown[]}> => ({chunk: there})),
    events: vi.fn(async (): Promise<unknown[]> => []),
    sendRawEvent: vi.fn(async (sent: {content: {values: Record<string, Record<string, string>>}}): Promise<string> => `$${Object.keys(sent).length}`),
  }
  const fake = fakeEngine({
    timeline: {roomEventRelations: calls.roomEventRelations, events: calls.events}, messages: {sendRawEvent: calls.sendRawEvent},
    room_state: {eventsRaw: async () => [{type: 'm.room.create', event_id: '$create'}]},
  })
  const endings: (() => void)[] = []
  let gap = (roomId: string) => void roomId
  const changed = vi.fn(async () => {})
  const values = createValues({engine: fake.engine, userId: ME, changed, onDispose: (act: () => void) => endings.push(act), onGap: (act: typeof gap) => { gap = act }} as unknown as ChatCore)
  const of = (name = 'n') => values.of(ROOM, name)?.map(({personId, value}) => [personId, value]) ?? null
  const sent = () => calls.sendRawEvent.mock.calls.map(([{content}]) => content.values)
  return {...fake, ...calls, values, changed, of, sent, gap: () => gap(ROOM), hear: (heard: unknown) => fake.emit({type: 'widget_room_event', event: heard}), end: () => endings.forEach(act => act())}
}
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('says nothing until the server has answered, then what each person set last', async () => {
  const {of, values, roomEventRelations} = open([event(BEA, {n: {[BEA]: 2}}), event(CEM, {n: {[CEM]: 'yes'}}), event(BEA, {n: {[BEA]: 1}})])
  expect(of()).toBeNull()
  await settle()
  expect(of()).toEqual([[CEM, 'yes'], [BEA, 2]])
  expect(values.of(ROOM, 'n'), 'the same until something changes').toBe(values.of(ROOM, 'n'))
  expect(of('other')).toEqual([])
  expect(roomEventRelations).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, event_id: '$create', rel_type: 'm.replace', limit: 100})
})

it('takes from others what nobody in the newest events says of themselves', async () => {
  const {of} = open([event(BEA, {n: {[BEA]: 2, [CEM]: 7, [ME]: 9}}), event(ME, {n: {[ME]: 3}})])
  of()
  await settle()
  expect(of()).toEqual([[ME, 3], [BEA, 2], [CEM, 7]])
})

it('leaves out what it can’t use', async () => {
  const good = event(BEA, {n: {[BEA]: 1.5}})
  const {of} = open([null, 'x', {type: 'm.room.encrypted', sender: BEA, content: {}}, event(CEM, {n: {[CEM]: {picture: 'mxc://x/y'}, a: null, b: [1], c: 'x'.repeat(1001)}}),
    {...good, sender: '@d:x', content: {values: {n: {'@d:x': 5, e: '{', f: '1e999'}}}}, {...good, sender: '@g:x', content: {values: 'n'}}, {...good, sender: 5}, good])
  of()
  await settle()
  expect(of()).toEqual([[BEA, 1.5]])
})

it('shows what others set as it comes, also while the server is still answering', async () => {
  const {of, hear, roomEventRelations} = open()
  const answer = Promise.withResolvers<{chunk: unknown[]}>()
  roomEventRelations.mockReturnValueOnce(answer.promise)
  of()
  hear(event(BEA, {n: {[BEA]: 2}}))
  hear(event(CEM, {n: {[CEM]: 1}}, {room_id: '!other:x'}))
  expect(of()).toBeNull()
  answer.resolve({chunk: [event(BEA, {n: {[BEA]: 1}})]})
  await settle()
  expect(of()).toEqual([[BEA, 2]])
  hear(event(BEA, {n: {[BEA]: 3}}))
  expect(of()).toEqual([[BEA, 3]])
})

it('goes by the newest answer, also if an older one comes after it', async () => {
  const {of, gap, roomEventRelations} = open([event(BEA, {n: {[BEA]: 2}})])
  const slow = Promise.withResolvers<{chunk: unknown[]}>()
  roomEventRelations.mockReturnValueOnce(slow.promise)
  of()
  gap()
  await settle()
  expect(of()).toEqual([[BEA, 2]])
  slow.resolve({chunk: [event(BEA, {n: {[BEA]: 1}})]})
  await settle()
  expect(of()).toEqual([[BEA, 2]])
})

it('has one’s own at once, and sends what’s set in quick succession together, with all it knows', async () => {
  const {of, values, sent, sendRawEvent} = open([event(BEA, {n: {[BEA]: 2}})])
  of()
  await settle()
  const first = values.put(ROOM, 'n', 1)
  expect(of()).toEqual([[BEA, 2], [ME, 1]])
  await first
  const more = [2, 3, 4].map(value => values.put(ROOM, 'n', value))
  const other = values.put(ROOM, 'other', true)
  expect(of()).toEqual([[BEA, 2], [ME, 4]])
  await settle()
  expect(sent()).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(5000)
  await Promise.all([...more, other])
  expect(sent()).toEqual([{n: {[BEA]: '2', [ME]: '1'}}, {n: {[BEA]: '2', [ME]: '4'}, other: {[ME]: 'true'}}])
  expect(sendRawEvent.mock.calls[0][0]).toMatchObject({room_id: ROOM, event_type: 'dev.achat.value', content: {'m.relates_to': {rel_type: 'm.replace', event_id: '$create'}}})
  expect(of()).toEqual([[BEA, 2], [ME, 4]])
})

it('goes back to what was there if it can’t be sent, but not over something newer', async () => {
  const {of, values, sendRawEvent} = open([event(ME, {n: {[ME]: 1}})])
  of()
  await settle()
  sendRawEvent.mockRejectedValueOnce(offline())
  await expect(values.put(ROOM, 'n', 2)).rejects.toThrow()
  expect(of()).toEqual([[ME, 1]])
  const answer = Promise.withResolvers<string>()
  sendRawEvent.mockReturnValueOnce(answer.promise)
  const failing = expect(values.put(ROOM, 'n', 3)).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(5000)
  const next = values.put(ROOM, 'n', 4)
  answer.reject(offline())
  await failing
  expect(of()).toEqual([[ME, 4]])
  await vi.advanceTimersByTimeAsync(5000)
  await next
  expect(of()).toEqual([[ME, 4]])
})

it('sends nothing before it knows what’s there, or it would take that back', async () => {
  const {values, sent, roomEventRelations} = open([event(ME, {n: {[ME]: 5, [BEA]: 1}})])
  roomEventRelations.mockRejectedValueOnce(offline())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await expect(values.put(ROOM, 'other', 1)).rejects.toThrow()
  expect(sent()).toEqual([])
  await vi.advanceTimersByTimeAsync(5000)
  await values.put(ROOM, 'other', 1)
  expect(sent()).toEqual([{n: {[ME]: '5', [BEA]: '1'}, other: {[ME]: '1'}}])
})

it('asks again after a failure, a gap, a lost connection, and when the room opens', async () => {
  const {of, values, emit, gap, roomEventRelations, end} = open([event(BEA, {n: {[BEA]: 2}})])
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  values.opened(ROOM)
  expect(roomEventRelations, 'nobody has asked for it').not.toHaveBeenCalled()
  roomEventRelations.mockRejectedValueOnce(offline())
  of()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(of()).toEqual([[BEA, 2]])
  expect(roomEventRelations).toHaveBeenCalledTimes(2)
  gap()
  emit({type: 'sync_status', state: 'live'})
  emit({type: 'sync_status', state: 'offline'})
  emit({type: 'sync_status', state: 'syncing'})
  await settle()
  expect(roomEventRelations).toHaveBeenCalledTimes(3)
  emit({type: 'sync_status', state: 'live'})
  values.opened(ROOM)
  await settle()
  expect(roomEventRelations).toHaveBeenCalledTimes(5)
  roomEventRelations.mockRejectedValue(offline())
  gap()
  await settle()
  end()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(roomEventRelations, 'and not after signing out').toHaveBeenCalledTimes(6)
})

it('uses what’s on the device where the server doesn’t show how the room began', async () => {
  const {of, events, roomEventRelations} = open()
  roomEventRelations.mockRejectedValue(refusal(404))
  events.mockResolvedValue([event(BEA, {n: {[BEA]: 2}}), event(BEA, {n: {[BEA]: 1}})])
  of()
  await settle()
  expect(of()).toEqual([[BEA, 2]])
})

it('refuses what can’t be shared, and too much of it', async () => {
  const {values, sent} = open([event(BEA, {n: Object.fromEntries(Array.from({length: 50}, (_, i) => [`@${i}:x`, 'x'.repeat(1000)]))})])
  for (const value of [{}, [], null, undefined, NaN, Infinity, 'x'.repeat(1001)]) await expect(values.put(ROOM, 'n', value as never)).rejects.toThrow('can be shared')
  for (const name of ['', 'x'.repeat(101), 5]) await expect(values.put(ROOM, name as never, 1)).rejects.toThrow('needs a name')
  await expect(values.put(ROOM, 'n', 1)).rejects.toThrow('too much')
  expect(sent()).toEqual([])
})
