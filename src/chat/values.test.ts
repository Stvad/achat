import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {createEngineChat} from './engineChat'
import {fakeEngine, item, offline, refusal, tooOften} from './engine.testing'
import {createValues, withoutOurs} from './values'

const ROOM = '!r:x'
const [ME, BEA, CEM] = ['@me:x', '@bea:x', '@cem:x']
type Said = Record<string, Record<string, unknown>>
/** `at` goes up with each change of a value. */
const event = (sender: string, values: Said, at = 1, over: object = {}) => ({type: 'dev.achat.value', sender, room_id: ROOM, content: {values: Object.fromEntries(Object.entries(values).map(([name, byPerson]) => [name, Object.fromEntries(Object.entries(byPerson).map(([id, value]) => [id, JSON.stringify([at, value])]))]))}, ...over})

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
  const sent = () => calls.sendRawEvent.mock.calls.map(([{content}]) => Object.fromEntries(Object.entries(content.values).map(([name, byPerson]) => [name, Object.fromEntries(Object.entries(byPerson).map(([id, text]) => [id, (JSON.parse(text) as unknown[])[1]]))])))
  return {...fake, ...calls, values, changed, of, sent, gap: () => gap(ROOM), hear: (heard: unknown) => fake.emit({type: 'widget_room_event', event: heard}), end: () => endings.forEach(act => act())}
}
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('says nothing until the server has answered, then what each person set last', async () => {
  const {of, values, roomEventRelations} = open([event(BEA, {n: {[BEA]: 2}}, 2), event(CEM, {n: {[CEM]: 'yes'}}), event(BEA, {n: {[BEA]: 1}})])
  expect(of()).toBeNull()
  await settle()
  expect(of()).toEqual([[BEA, 2], [CEM, 'yes']])
  expect(values.of(ROOM, 'n'), 'the same until something changes').toBe(values.of(ROOM, 'n'))
  expect(of('other')).toEqual([])
  expect(roomEventRelations).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, event_id: '$create', rel_type: 'm.replace', limit: 100, from: null})
})

it('takes from others only what somebody doesn’t say themselves', async () => {
  const {of} = open([event(BEA, {n: {[BEA]: 2, [CEM]: 7, [ME]: 9}}, 5), event(ME, {n: {[ME]: 3}})])
  of()
  await settle()
  expect(of()).toEqual([[BEA, 2], [CEM, 7], [ME, 3]])
})

it('leaves out what it can’t use', async () => {
  const good = event(BEA, {n: {[BEA]: 1.5}})
  const {of} = open([null, 'x', {type: 'm.room.encrypted', sender: BEA, content: {}}, event(CEM, {n: {[CEM]: {picture: 'mxc://x/y'}, a: null, b: [1], c: 'x'.repeat(1001)}}),
    {...good, sender: '@d:x', content: {values: {n: {'@d:x': 5, e: '{', f: '[1,1e999]', g: '[1.5,1]', h: '7', i: 'null'}}}}, {...good, sender: '@g:x', content: {values: 'n'}}, {...good, sender: 5}, good])
  of()
  await settle()
  expect(of()).toEqual([[BEA, 1.5]])
})

it('shows what others set as it comes, also while the server is still answering', async () => {
  const {of, hear, roomEventRelations} = open()
  const answer = Promise.withResolvers<{chunk: unknown[]}>()
  roomEventRelations.mockReturnValueOnce(answer.promise)
  of()
  hear(event(BEA, {n: {[BEA]: 2}}, 2))
  hear(event(CEM, {n: {[CEM]: 1}}, 1, {room_id: '!other:x'}))
  hear({...event(CEM, {n: {[CEM]: 1}}), type: 'm.room.message'})
  expect(of()).toBeNull()
  answer.resolve({chunk: [event(BEA, {n: {[BEA]: 1}})]})
  await settle()
  expect(of()).toEqual([[BEA, 2]])
  hear(event(BEA, {n: {[BEA]: 3}}, 3))
  expect(of()).toEqual([[BEA, 3]])
})

it('isn’t put back by an older answer that comes after a newer one', async () => {
  const {of, gap, roomEventRelations} = open([event(BEA, {n: {[BEA]: 2}}, 2)])
  const slow = Promise.withResolvers<{chunk: unknown[]}>()
  roomEventRelations.mockReturnValueOnce(slow.promise)
  of()
  await settle()
  gap()
  of()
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
  expect(sent()).toEqual([{n: {[BEA]: 2, [ME]: 1}}, {n: {[BEA]: 2, [ME]: 4}, other: {[ME]: true}}])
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
  expect(sent()).toEqual([{n: {[ME]: 5, [BEA]: 1}, other: {[ME]: 1}}])
})

it('asks again after a failure, a gap, a lost connection, and when the room opens, if it’s shown', async () => {
  const {of, values, emit, gap, roomEventRelations} = open([event(BEA, {n: {[BEA]: 2}})])
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  values.opened(ROOM)
  roomEventRelations.mockRejectedValueOnce(offline())
  of()
  await settle()
  expect(of()).toBeNull()
  expect(roomEventRelations, 'not each time it’s drawn').toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(30_000)
  of()
  await settle()
  expect(of()).toEqual([[BEA, 2]])
  emit({type: 'sync_status', state: 'live'})
  emit({type: 'sync_status', state: 'offline'})
  emit({type: 'sync_status', state: 'syncing'})
  expect(of()).toEqual([[BEA, 2]])
  for (const [again, times] of [[gap, 3], [() => emit({type: 'sync_status', state: 'live'}), 4], [() => values.opened(ROOM), 5]] as const) {
    again()
    await settle()
    expect(roomEventRelations).toHaveBeenCalledTimes(times - 1)
    expect(of(), 'until it’s known what was missed').toBeNull()
    await settle()
    expect(of()).toEqual([[BEA, 2]])
    expect(roomEventRelations).toHaveBeenCalledTimes(times)
  }
})

it('asks ever less often, and as late as the server wants', async () => {
  const {of, roomEventRelations} = open()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  roomEventRelations.mockRejectedValueOnce(tooOften(200_000)).mockRejectedValue(offline())
  const asked = async (ms: number) => {
    for (let i = 0; i < ms / 10_000; i++) {
      of()
      await vi.advanceTimersByTimeAsync(10_000)
    }
    return roomEventRelations.mock.calls.length
  }
  expect(await asked(190_000)).toBe(1)
  expect(await asked(20_000)).toBe(2)
  expect(await asked(3_600_000)).toBeLessThan(12)
})

it('uses what’s on the device where the server doesn’t show how the room began', async () => {
  const {of, events, roomEventRelations} = open()
  roomEventRelations.mockRejectedValue(refusal(404))
  events.mockResolvedValue([event(BEA, {n: {[BEA]: 2}}), event(BEA, {n: {[BEA]: 1}})])
  of()
  await settle()
  expect(of()).toEqual([[BEA, 2]])
})

it('refuses what can’t be shared', async () => {
  const {values, sent} = open()
  for (const value of [{}, [], null, undefined, NaN, Infinity, 'x'.repeat(1001)]) await expect(values.put(ROOM, 'n', value as never)).rejects.toThrow('can be shared')
  for (const name of ['', 'x'.repeat(101), 5]) await expect(values.put(ROOM, name as never, 1)).rejects.toThrow('needs a name')
  expect(sent()).toEqual([])
})

it('lets nobody fill it up for the others, only for themselves', async () => {
  const many = Object.fromEntries(Array.from({length: 60}, (_, i) => [`@${i}:x`, 'x'.repeat(1000)]))
  const {values, sent} = open([event(BEA, {m: {[BEA]: 1}}, Number.MAX_SAFE_INTEGER), event(CEM, {n: many}, Number.MAX_SAFE_INTEGER - 1)])
  await values.put(ROOM, 'n', 1)
  expect(sent()[0]).toMatchObject({n: {[ME]: 1}, m: {[BEA]: 1}})
  expect(Object.keys(sent()[0].n).length).toBeGreaterThan(30)
  expect(JSON.stringify(sent()[0]).length).toBeLessThan(45_000)

  const own = open([event(ME, Object.fromEntries(Array.from({length: 60}, (_, i) => [`n${i}`, {[ME]: 'x'.repeat(1000)}])))])
  await expect(own.values.put(ROOM, 'n', 1)).rejects.toThrow('too much')
  expect(own.sent()).toEqual([])
})

const locked = {type: 'm.room.encrypted', sender: ME, content: {}}
it('waits for the keys to one’s own on a new device, and goes on without them if they don’t come', async () => {
  const {of, values, sent, roomEventRelations} = open([event(ME, {n: {[ME]: 50}})])
  roomEventRelations.mockResolvedValueOnce({chunk: [locked]})
  of()
  await settle()
  expect(of()).toBeNull()
  await vi.advanceTimersByTimeAsync(1000)
  expect(of()).toEqual([[ME, 50]])
  await values.put(ROOM, 'n', 51)
  expect(sent()).toEqual([{n: {[ME]: 51}}])

  const some = open([event(ME, {n: {[ME]: 50}}), locked])
  some.of()
  await settle()
  expect(some.of(), 'a newer one has all of them').toEqual([[ME, 50]])

  const without = open([locked])
  without.of()
  await vi.advanceTimersByTimeAsync(5000)
  expect(without.of()).toEqual([])
})

it('shows what it can read while others’ keys are still missing', async () => {
  const {of, roomEventRelations} = open([event(CEM, {n: {[CEM]: 2}}), event(BEA, {n: {[BEA]: 1}})])
  roomEventRelations.mockResolvedValueOnce({chunk: [{...locked, sender: CEM}, event(BEA, {n: {[BEA]: 1}})]})
  of()
  await settle()
  expect(of()).toEqual([[BEA, 1]])
  await vi.advanceTimersByTimeAsync(1000)
  expect(of()).toEqual([[BEA, 1], [CEM, 2]])
})

it('goes by one’s own word, however high a number others put on theirs', async () => {
  const {of, values, sendRawEvent} = open([event(BEA, {n: {[ME]: 999}}, Number.MAX_SAFE_INTEGER)])
  await values.put(ROOM, 'n', 1)
  expect(of()).toEqual([[ME, 1]])
  expect(JSON.parse(sendRawEvent.mock.calls[0][0].content.values.n[ME])).toEqual([Date.now(), 1])
})

it('goes on from a device of theirs whose clock is ahead', async () => {
  const later = Date.now() + 600_000
  const {values, sendRawEvent} = open([event(ME, {n: {[ME]: 1}}, later)])
  await values.put(ROOM, 'n', 2)
  expect(JSON.parse(sendRawEvent.mock.calls[0][0].content.values.n[ME])).toEqual([later + 1, 2])
})

it('takes the newest even if it comes before an older one', async () => {
  const {of, hear} = open([event(BEA, {n: {[BEA]: 5}}, 10)])
  of()
  await settle()
  hear(event(BEA, {n: {[BEA]: 9}}, 9))
  expect(of()).toEqual([[BEA, 5]])
})

it('never sends before anything is known, whichever answer fails', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {values, gap, roomEventRelations, sent} = open([event(ME, {n: {[ME]: 50}})])
  const slow = Promise.withResolvers<{chunk: unknown[]}>()
  roomEventRelations.mockReturnValueOnce(slow.promise)
  const put = values.put(ROOM, 'other', 1).catch(() => {})
  await settle()
  roomEventRelations.mockRejectedValueOnce(offline())
  gap()
  await settle()
  slow.resolve({chunk: [event(ME, {n: {[ME]: 50}})]})
  await put
  for (const one of sent()) expect(one).toMatchObject({n: {[ME]: 50}})
})

it('sends the same value again if the first time fails', async () => {
  const {of, values, sendRawEvent, sent} = open([event(ME, {n: {[ME]: 'no'}})])
  of()
  await settle()
  const answer = Promise.withResolvers<string>()
  sendRawEvent.mockReturnValueOnce(answer.promise)
  const first = values.put(ROOM, 'n', 'yes').catch(() => {})
  await settle()
  const again = values.put(ROOM, 'n', 'yes')
  answer.reject(offline())
  await first
  await vi.advanceTimersByTimeAsync(5000)
  await again
  expect(sent().at(-1)).toEqual({n: {[ME]: 'yes'}})
})

it('keeps what’s put while the first look goes on, if the send before it fails', async () => {
  const {values, sendRawEvent, sent, roomEventRelations} = open()
  const slow = Promise.withResolvers<{chunk: unknown[]}>()
  roomEventRelations.mockReturnValueOnce(slow.promise)
  sendRawEvent.mockRejectedValueOnce(offline())
  const first = values.put(ROOM, 'n', 1).catch(() => {})
  await settle()
  const second = values.put(ROOM, 'n', 2)
  slow.resolve({chunk: []})
  await first
  await vi.advanceTimersByTimeAsync(5000)
  await second
  expect(sent().at(-1)).toEqual({n: {[ME]: 2}})
})

it('isn’t put back by an echo of one’s own that comes late', async () => {
  const {of, values, hear} = open()
  of()
  await settle()
  await values.put(ROOM, 'n', 1)
  const two = values.put(ROOM, 'n', 2)
  await vi.advanceTimersByTimeAsync(5000)
  await two
  hear(event(ME, {n: {[ME]: 1}}))
  expect(of()).toEqual([[ME, 2]])
})

it('goes on after a send that never ends', async () => {
  const {of, values, sendRawEvent} = open()
  of()
  await settle()
  sendRawEvent.mockReturnValueOnce(new Promise(() => {}))
  void values.put(ROOM, 'n', 1).catch(() => {})
  await settle()
  void values.put(ROOM, 'n', 2).catch(() => {})
  await vi.advanceTimersByTimeAsync(3_600_000)
  expect(sendRawEvent).toHaveBeenCalledTimes(2)
})

it('takes nothing back that another device of the same person set meanwhile', async () => {
  const {of, values, emit, roomEventRelations, sent} = open([event(ME, {n: {[ME]: 3}})])
  of()
  await settle()
  emit({type: 'sync_status', state: 'offline'})
  roomEventRelations.mockImplementation(async () => { await new Promise(r => setTimeout(r, 500)); return {chunk: [event(ME, {n: {[ME]: 10}}, 2)]} })
  emit({type: 'sync_status', state: 'live'})
  const put = values.put(ROOM, 'other', 1)
  await vi.advanceTimersByTimeAsync(1000)
  await put
  expect(sent()).toEqual([{n: {[ME]: 10}, other: {[ME]: 1}}])
})

it('keeps what another device set, if the answer to an older send comes later', async () => {
  const {of, values, hear, sendRawEvent} = open()
  of()
  await settle()
  const answer = Promise.withResolvers<string>()
  sendRawEvent.mockReturnValueOnce(answer.promise)
  const put = values.put(ROOM, 'n', 1)
  await settle()
  hear(event(ME, {n: {[ME]: 1}}, Date.now()))
  hear(event(ME, {n: {[ME]: 9}}, Date.now() + 1))
  answer.resolve('$one')
  await put
  expect(of()).toEqual([[ME, 9]])
})

it('says with each that it’s no sign of having read anything', async () => {
  const {values, sendRawEvent} = open()
  await values.put(ROOM, 'n', 1)
  expect(sendRawEvent.mock.calls[0][0].content).toMatchObject({'dev.achat.by_extension': {}})
})

it('gives extensions all but what achat says itself, which can be longer', async () => {
  const [ours, long] = ['dev.achat.extensions', 'x'.repeat(4000)]
  const {values, of, sent} = open([event(BEA, {n: {[BEA]: 1}, [ours]: {[BEA]: long}})])
  const given = withoutOurs(values)
  expect([given.of(ROOM, ours), given.of(ROOM, 'n')]).toEqual([null, null])
  await settle()
  expect([given.of(ROOM, ours), given.of(ROOM, 'n'), of(ours)]).toEqual([[], [{personId: BEA, value: 1}], [[BEA, long]]])
  await expect(given.put(ROOM, ours, 'x')).rejects.toThrow('only for achat itself')
  await expect(given.put(ROOM, 'n', long)).rejects.toThrow('at most 1000 characters')
  await expect(values.put(ROOM, ours, `${long}x`)).rejects.toThrow('at most 4000 characters')
  expect(sent()).toEqual([])
  await given.put(ROOM, 'n', 2)
  expect(sent(), 'and nobody passes it on for somebody').toEqual([{n: {[ME]: 2, [BEA]: 1}}])
})

it('takes only from each person themselves what achat says of them', async () => {
  const ours = 'dev.achat.extensions'
  const {of} = open([event(BEA, {[ours]: {[BEA]: 'a $1', [CEM]: 'a $1', [ME]: 'a $1'}}, 9), event(CEM, {[ours]: {[CEM]: 'a $2'}})])
  of()
  await settle()
  expect(of(ours)).toEqual([[BEA, 'a $1'], [CEM, 'a $2']])
})

it('keeps what achat says out where extensions need the room', async () => {
  const ours = 'dev.achat.extensions'
  const full = Object.fromEntries(Array.from({length: 43}, (_, i) => [`v${i}`, {[ME]: 'x'.repeat(1000)}]))
  const {values, sent} = open([event(ME, full), event(BEA, {n: {[BEA]: 1}})])
  const [theirs, achats] = [values.put(ROOM, 'n', 1), values.put(ROOM, ours, 'x'.repeat(4000))]
  await Promise.all([theirs, achats])
  expect(sent()[0]).toEqual({...Object.fromEntries(Object.keys(full).map(name => [name, {[ME]: 'x'.repeat(1000)}])), n: {[ME]: 1, [BEA]: 1}})
})

it('asks right before it goes out whether that’s still to be, and sends the others without it', async () => {
  const ours = 'dev.achat.extensions'
  const {values, of, sent} = open()
  await values.put(ROOM, 'n', 1)
  let may = true
  const refused = expect(values.put(ROOM, ours, 'a $1', () => may)).rejects.toThrow('any more')
  may = false
  await vi.advanceTimersByTimeAsync(5000)
  await refused
  expect([sent(), of(ours)]).toEqual([[{n: {[ME]: 1}}], []])
  const both = [values.put(ROOM, ours, 'a $1', () => may), values.put(ROOM, 'n', 2)]
  await vi.advanceTimersByTimeAsync(5000)
  await Promise.all(both)
  expect([sent().at(-1), of(ours)]).toEqual([{n: {[ME]: 2}}, []])
})

it('lets achat say nothing while one’s own can’t be read, because it would take the place of that', async () => {
  const ours = 'dev.achat.extensions'
  const locked = {type: 'm.room.encrypted', sender: ME, content: {}}
  const {values, sent, roomEventRelations} = open([locked])
  const refused = expect(values.put(ROOM, ours, 'a $1')).rejects.toThrow('can’t read yet')
  await vi.advanceTimersByTimeAsync(5000)
  await refused
  expect(sent()).toEqual([])
  roomEventRelations.mockResolvedValue({chunk: [event(ME, {n: {[ME]: 50}})]})
  await vi.advanceTimersByTimeAsync(5000)
  await values.put(ROOM, ours, 'a $1')
  expect(sent(), 'once the key is there').toEqual([{n: {[ME]: 50}, [ours]: {[ME]: 'a $1'}}])
  roomEventRelations.mockResolvedValue({chunk: [locked]})
  values.opened(ROOM)
  void values.put(ROOM, ours, 'b $1').catch(() => {})
  const pressed = values.put(ROOM, 'n', 51)
  await vi.advanceTimersByTimeAsync(10_000)
  await pressed
  expect(sent().at(-1), 'what the person does goes out, with that').toEqual({n: {[ME]: 51}, [ours]: {[ME]: 'b $1'}})
})

it('sends nothing after signing out', async () => {
  const {values, roomEventRelations, sent, end} = open()
  const slow = Promise.withResolvers<{chunk: unknown[]}>()
  roomEventRelations.mockReturnValueOnce(slow.promise)
  void values.put(ROOM, 'n', 1).catch(() => {})
  await settle()
  end()
  slow.resolve({chunk: []})
  await settle()
  expect(sent()).toEqual([])
})

it('takes over a value whose key comes after it, which the engine tells only of an open conversation', async () => {
  const {engine, emit} = fakeEngine({
    account: {setReadReceipts: async () => null},
    timeline: {subscribeRoomList: async () => ({subscription: 1}), subscribe: async () => ({subscription: 2, items: []}), unsubscribe: async () => null, roomEventRelations: async () => ({chunk: []})},
    room_state: {eventsRaw: async () => [{event_id: '$create'}], accountData: async () => null},
  })
  const {values, whoHas, messages, dispose} = createEngineChat(engine, {userId: ME, deviceId: 'D'})
  messages(ROOM)
  values.of(ROOM, 'n')
  await settle()
  const {type: event_type, sender, content} = event(BEA, {n: {[BEA]: 2}})
  const tell = (subscription: number, over: object = {}) => emit({type: 'timeline_aggregations', subscription, items: [item('v', {sender, content: {kind: 'hidden_event', event_type, content, ...over}})]})
  tell(3)
  tell(2, {event_type: 'm.reaction'})
  tell(2, {kind: 'redacted'})
  expect(values.of(ROOM, 'n')).toEqual([])
  tell(2)
  expect(values.of(ROOM, 'n')).toEqual([{personId: BEA, value: 2}])
  await expect(values.put(ROOM, 'dev.achat.extensions', ''), 'what achat says itself').rejects.toThrow('only for achat itself')
  expect(whoHas.in(ROOM)).toEqual(new Map())
  dispose()
})
