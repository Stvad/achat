import {createHash} from 'node:crypto'
import {afterEach, describe, expect, it, vi, type Mock} from 'vitest'
import type {RoomPerson} from './api'
import {keepFiles} from './codeFiles.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {pictureOf} from './extensionPictures.testing'
import {createRoomExtensions} from './roomExtensions'
import {createRoomSettings} from './roomSettings'

const ROOM = '!a:x'
const TYPE = 'dev.achat.room.extension'
const FIELD = 'dev.achat.extension'
const pointer = (id: string, event: unknown = '$1', sender = '@ann:x') => ({type: TYPE, state_key: id, sender, content: {event}})
const member = (user_id: string, power_level: number) => ({user_id, display_name: user_id.slice(1, 4), power_level, membership: 'join', avatar_url: null})
const code = {id: 'a', eventId: '$1', addedBy: '@ann:x'}

const start = ({level = 50, needed = {}, encrypted = false, event = {}, verified = null, server = keepFiles()}: {
  level?: number; needed?: Record<string, number>; encrypted?: boolean | null; event?: object; verified?: unknown; server?: ReturnType<typeof keepFiles>
} = {}) => {
  const [eventsRaw, fullState] = [vi.fn(async (): Promise<unknown[]> => []), vi.fn(async (): Promise<unknown[]> => [])]
  const sendEvent = vi.fn<(params: object) => Promise<void>>(async () => {})
  const sendRawEvent = vi.fn<(params: object) => Promise<string>>(async () => '$sent')
  const eventSource = vi.fn(async ({event_id: id}: {event_id: string}): Promise<unknown> => (id === '$change' ? {source: JSON.stringify({type: TYPE}), encrypted: false} : {source: JSON.stringify(source), encrypted: verified !== null, encryption: JSON.stringify({verification_state_now: verified})}))
  const source = {sender: '@ann:x', content: {body: 'Added', 'dev.achat.extension': {source: 'export default 1'}}, ...event}
  const {engine, emit} = fakeEngine({
    room_state: {eventsRaw, fullState, sendEvent}, messages: {sendRawEvent},
    timeline: {eventSource},
    members: {
      permissions: async () => ({own_power_level: level}), powerLevels: async () => ({state_default: 50, events: needed}),
      list: async () => [member('@ann:x', 100), member('@bob:x', 50), member('@cat:x', 0)],
    },
  })
  const changed = vi.fn(async () => {})
  const endings: (() => void)[] = []
  let gap: (roomId: string) => void = () => {}
  let state: Parameters<ChatCore['onState']>[0] = () => {}
  let joined = [ROOM, '!other:x', '!third:x', '!behind:x']
  const core = {engine: {...server, ...engine}, changed, userId: '@ann:x', rooms: () => joined.map(room_id => ({room_id, encrypted, state: 'joined'})), onDispose: (act: () => void) => endings.push(act), onGap: (act: typeof gap) => { gap = act }, onState: (act: typeof state) => { state = act }}
  const extensions = createRoomExtensions(core as unknown as ChatCore)
  const listTells = (room = ROOM) => emit({type: 'room_list_diff', diffs: [{op: 'set', index: 0, value: {room_id: room}}]})
  return {
    extensions, server, changed, emit, eventsRaw, fullState, eventSource, sendEvent, sendRawEvent, listTells,
    leave: () => { joined = joined.filter(id => id !== ROOM) }, comeBack: () => { joined = [...joined, ROOM] },
    gap: (roomId = ROOM) => gap(roomId), dispose: () => endings.forEach(act => act()),
    /** That an extension points to another message now, or to none. */
    conversationTells: (id = 'a', event: string | null = null, {isNewest = true, roomId = ROOM, type = TYPE} = {}) =>
      state(roomId, [{kind: 'state_event', event_type: type, state_key: id, content: event ? {event} : {}, prev_content: null, change: null, event_id: '$change'}], isNewest),
    offlineAndBack: () => ['offline', 'live'].forEach(state => emit({type: 'sync_status', state})),
    events: (roomId = ROOM) => extensions.list(roomId).map(({eventId}) => eventId),
  }
}
const settle = () => new Promise(resolve => setTimeout(resolve))
/** The server has from then on what was sent there. */
const takesWhatIsSent = ({sendEvent, fullState}: Pick<ReturnType<typeof start>, 'sendEvent' | 'fullState'>) => sendEvent.mockImplementation(async params => {
  const {state_key: id, content} = params as {state_key: string; content: {event: string}}
  fullState.mockResolvedValue([pointer(id, content.event)])
})
/** Answers that come when the test says so. */
const later = (call: Mock<() => Promise<unknown[]>>) => {
  const answers: ((state: unknown[]) => void)[] = []
  call.mockImplementation(() => new Promise(resolve => answers.push(resolve)))
  return answers
}

it('reads what a room carries once it’s open, and follows what others change', async () => {
  const {extensions, changed, eventsRaw, fullState, listTells, conversationTells, events} = start()
  eventsRaw.mockResolvedValue([pointer('b', '$2'), pointer('a')])
  listTells()
  expect(eventsRaw, 'nobody opened this room').not.toHaveBeenCalled()
  expect(events()).toEqual([])
  extensions.open(ROOM)
  expect(extensions.isSettled(ROOM), 'nobody has answered').toBe(false)
  await settle()
  const list = extensions.list(ROOM)
  expect(list).toEqual([code, {...code, id: 'b', eventId: '$2'}])
  listTells('!other:x')
  conversationTells('', null, {type: 'm.room.topic'})
  conversationTells('a', null, {roomId: '!other:x'})
  expect(eventsRaw).toHaveBeenCalledOnce()
  listTells()
  await settle()
  expect(extensions.list(ROOM), 'the same until something changes').toBe(list)
  expect(changed).toHaveBeenCalledOnce()
  expect(fullState, 'which can be megabytes').not.toHaveBeenCalled()
  fullState.mockResolvedValue([{...pointer('a'), content: {}}, pointer('b', '$2')])
  conversationTells()
  await settle()
  expect(events(), 'one was removed').toEqual(['$2'])
})

it('asks the server what a room has that isn’t open', async () => {
  const {extensions, fullState, eventsRaw} = start()
  fullState.mockResolvedValue([pointer('a')])
  expect(await extensions.current(ROOM)).toEqual([code])
  expect(eventsRaw, 'which can be old').not.toHaveBeenCalled()
})

it('can ask the server that without following it from then on', async () => {
  const {extensions, fullState, listTells, offlineAndBack} = start()
  fullState.mockResolvedValue([pointer('a')])
  expect(await extensions.ask(ROOM)).toEqual([code])
  listTells()
  offlineAndBack()
  await settle()
  expect([fullState.mock.calls.length, extensions.list(ROOM)]).toEqual([1, []])
})

it.each([[null], [7], [{}], [{...pointer('a'), content: null}], [pointer('a', 5)], [pointer('a', '')], [pointer('')], [pointer('a b')], [pointer('"'.repeat(20))], [pointer('a'.repeat(65))], [{...pointer('a'), sender: undefined}]])(
  'takes %j from someone else for nothing', async raw => {
    const {extensions, eventsRaw, events} = start()
    eventsRaw.mockResolvedValue([raw])
    extensions.open(ROOM)
    await settle()
    expect(events()).toEqual([])
  })

// The engine answers from a copy of a room's state that it keeps for a while.
describe('once a conversation tells of a change', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })
  const opened = async () => {
    vi.useFakeTimers()
    const all = start()
    const ofServer = later(all.fullState)
    all.eventsRaw.mockResolvedValue([pointer('a'), pointer('b', '$2')])
    all.extensions.open(ROOM)
    await vi.advanceTimersByTimeAsync(0)
    expect(all.events()).toEqual(['$1', '$2'])
    all.eventsRaw.mockResolvedValue([])
    return {...all, answer: async (nth: number, ...state: unknown[]) => {
      ofServer[nth](state)
      await vi.advanceTimersByTimeAsync(0)
    }}
  }

  it.each([['none', null, [], []], ['another', '$3', [pointer('a', '$3')], ['$3']]] as const)('leaves out that one at once, and no other, until the server has said what it is: %s', async (_, event, state, then) => {
    const {extensions, conversationTells, events, changed, eventsRaw, listTells, answer} = await opened()
    changed.mockClear()
    conversationTells('a', event)
    await vi.advanceTimersByTimeAsync(0)
    expect([events(), extensions.replaced(ROOM)]).toEqual([['$2'], event ? ['a'] : []])
    expect(changed).toHaveBeenCalledOnce()
    listTells()
    await answer(0, ...state, pointer('b', '$2'))
    expect([events(), extensions.replaced(ROOM)]).toEqual([[...then, '$2'], []])
    expect(eventsRaw, 'the engine isn’t asked any more').toHaveBeenCalledOnce()
  })

  it.each(['a gap', 'a change'])('isn’t settled after %s until the server has answered a later question, and tells of that also if the list stays the same', async what => {
    const {extensions, conversationTells, gap, changed, answer, offlineAndBack} = await opened()
    expect([extensions.isSettled(ROOM), extensions.isSettled('!other:x')]).toEqual([true, false])
    offlineAndBack()
    const tell = () => (what === 'a gap' ? gap() : conversationTells('a', '$1'))
    tell()
    await vi.advanceTimersByTimeAsync(0)
    expect([extensions.isSettled(ROOM), extensions.list(ROOM).length]).toEqual([false, 2])
    tell() // while that question is on its way
    changed.mockClear()
    await answer(0, pointer('a'), pointer('b', '$2'))
    expect([extensions.isSettled(ROOM), changed.mock.calls.length]).toEqual([false, 0])
    await vi.advanceTimersByTimeAsync(2000)
    await answer(1, pointer('a'), pointer('b', '$2'))
    expect([extensions.isSettled(ROOM), changed.mock.calls.length]).toEqual([true, 1])
  })

  it('isn’t settled either if there was a gap while another room was open', async () => {
    const {extensions, gap, answer} = await opened()
    extensions.open('!other:x')
    gap('!other:x')
    extensions.open(ROOM)
    expect(extensions.isSettled(ROOM)).toBe(false)
    await answer(0, pointer('a'), pointer('b', '$2'))
    await answer(1, pointer('a'), pointer('b', '$2'))
    expect(extensions.isSettled(ROOM)).toBe(true)
  })

  it('isn’t settled by an answer that one’s own change came after', async () => {
    const {extensions, gap, answer, events} = await opened()
    gap()
    const removing = extensions.remove(ROOM, 'a')
    await vi.advanceTimersByTimeAsync(0)
    await answer(0, pointer('a', '$3'), pointer('b', '$2'))
    expect([events(), extensions.isSettled(ROOM)]).toEqual([['$2'], false])
    await answer(1, pointer('b', '$2'))
    await removing
    expect([events(), extensions.isSettled(ROOM)]).toEqual([['$2'], true])
  })

  it('says at once that one is gone after all which seemed to have another version, and has nothing of a room that this person left', async () => {
    const {extensions, conversationTells, changed, leave} = await opened()
    conversationTells('a', '$3')
    conversationTells('b', '$4')
    await vi.advanceTimersByTimeAsync(0)
    const list = extensions.list(ROOM)
    expect([list, extensions.replaced(ROOM)]).toEqual([[], ['a', 'b']])
    changed.mockClear()
    conversationTells('a')
    await vi.advanceTimersByTimeAsync(0)
    expect([extensions.list(ROOM), extensions.replaced(ROOM), changed.mock.calls.length]).toEqual([[], ['b'], 1])
    expect(extensions.list(ROOM), 'so that whoever follows the list hears of it').not.toBe(list)
    leave()
    expect(extensions.replaced(ROOM)).toEqual([])
  })

  it('leaves none out for what it has already, nor for older changes', async () => {
    const {conversationTells, events, changed, answer} = await opened()
    changed.mockClear()
    conversationTells('a', '$1')
    conversationTells('b', null, {isNewest: false})
    await vi.advanceTimersByTimeAsync(0)
    expect([events(), changed.mock.calls.length]).toEqual([['$1', '$2'], 0])
    await answer(0, pointer('a'))
    expect(events(), 'but the server is asked').toEqual(['$1'])
  })

  it('doesn’t take one from an answer that’s older than the news of it, also if it wasn’t known before', async () => {
    const {extensions, eventsRaw, fullState, conversationTells, events} = start()
    const ofEngine = later(eventsRaw)
    later(fullState)
    extensions.open(ROOM)
    conversationTells('a')
    ofEngine[0]([pointer('a'), pointer('b', '$2')])
    await settle()
    expect(events()).toEqual(['$2'])
  })

  it.each([[{encrypted: true}], [{source: '{"type":"m.room.encrypted"}', encrypted: false}]])('goes by what the engine confirms, and asks in any case: %j', async answered => {
    const {conversationTells, events, answer, eventSource, fullState} = await opened()
    eventSource.mockResolvedValue(answered)
    conversationTells('a')
    await vi.advanceTimersByTimeAsync(0)
    expect(events()).toEqual(['$1', '$2'])
    expect(eventSource).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, event_id: '$change', include_original: false})
    expect(fullState).toHaveBeenCalledOnce()
    await answer(0, pointer('a'), pointer('b', '$2'))
    expect(events()).toEqual(['$1', '$2'])
  })

  it('goes by a change that it can’t look at, and by none that an answer has overtaken meanwhile', async () => {
    const {conversationTells, events, answer, eventSource} = await opened()
    eventSource.mockRejectedValueOnce(new Error('gone'))
    conversationTells('a')
    await vi.advanceTimersByTimeAsync(0)
    expect(events()).toEqual(['$2'])
    const source = Promise.withResolvers<unknown>()
    eventSource.mockReturnValueOnce(source.promise)
    await answer(0, pointer('a'), pointer('b', '$2'))
    await vi.advanceTimersByTimeAsync(5000)
    conversationTells('b')
    await answer(1, pointer('a'), pointer('b', '$5'))
    source.resolve({source: JSON.stringify({type: TYPE}), encrypted: false})
    await vi.advanceTimersByTimeAsync(0)
    expect(events()).toEqual(['$1', '$5'])
  })

  it('goes by the last of several changes, whichever could be looked at first', async () => {
    const {conversationTells, events, eventSource} = await opened()
    const first = Promise.withResolvers<unknown>()
    eventSource.mockReturnValueOnce(first.promise)
    conversationTells('a', '$1')
    conversationTells('a', null)
    await vi.advanceTimersByTimeAsync(0)
    expect(events()).toEqual(['$2'])
    first.resolve({source: JSON.stringify({type: TYPE}), encrypted: false})
    await vi.advanceTimersByTimeAsync(0)
    expect(events()).toEqual(['$2'])
  })

  it.each([31, 70, 200])('takes an answer that comes after %i seconds, and then asks no more', async seconds => {
    const {extensions, fullState, listTells, gap, events} = await opened()
    let asked = 0
    fullState.mockImplementation(() => {
      asked++
      return new Promise(resolve => setTimeout(() => resolve([pointer('b', '$2')]), seconds * 1000))
    })
    extensions.open('!other:x')
    gap()
    listTells()
    await vi.advanceTimersByTimeAsync(seconds * 1000 + 100)
    expect(events()).toEqual(['$2'])
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(asked).toBeLessThanOrEqual(5)
    const before = asked
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(asked).toBe(before)
  })

  it('asks also after the clock was put back', async () => {
    const {conversationTells, fullState, answer} = await opened()
    conversationTells('a')
    await answer(0, pointer('b', '$2'))
    vi.setSystemTime(Date.now() - 3_600_000)
    conversationTells('b')
    await vi.advanceTimersByTimeAsync(5000)
    expect(fullState).toHaveBeenCalledTimes(2)
  })

  it('asks less and less often while changes go on, and at once again after a quiet time', async () => {
    const {conversationTells, fullState} = await opened()
    fullState.mockResolvedValue([pointer('b', '$2')])
    const askedIn = async (seconds: number) => {
      fullState.mockClear()
      for (let i = 0; i < seconds * 4; i++) {
        conversationTells('a', `$${i}`)
        await vi.advanceTimersByTimeAsync(250)
      }
      return fullState.mock.calls.length
    }
    expect(await askedIn(60)).toBeLessThanOrEqual(7)
    expect(await askedIn(300)).toBeLessThanOrEqual(11)
    await vi.advanceTimersByTimeAsync(120_000)
    fullState.mockClear()
    conversationTells('a')
    expect(fullState).toHaveBeenCalledOnce()
  })

  it('goes on leaving it out while the server doesn’t answer, and asks again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {conversationTells, events, answer, fullState} = await opened()
    conversationTells('a')
    await vi.advanceTimersByTimeAsync(59_000)
    expect([events(), fullState.mock.calls.length], 'one that hangs is given up').toEqual([['$2'], 1])
    await vi.advanceTimersByTimeAsync(2000)
    expect([events(), fullState.mock.calls.length]).toEqual([['$2'], 2])
    await answer(1, pointer('a', '$4'), pointer('b', '$2'))
    expect(events()).toEqual(['$4', '$2'])
  })

  it('has it back only by what was asked after that, or if it’s what was told', async () => {
    const {extensions, conversationTells, events, answer} = await opened()
    void extensions.current(ROOM)
    conversationTells('a')
    await answer(0, pointer('a'), pointer('b', '$2'))
    expect(events(), 'asked before').toEqual(['$2'])
    await answer(1, pointer('a', '$5'), pointer('b', '$2'))
    expect(events()).toEqual(['$5', '$2'])
    void extensions.current(ROOM)
    conversationTells('a', '$6')
    await answer(2, pointer('a', '$6'), pointer('b', '$2'))
    expect(events()).toEqual(['$6', '$2'])
  })

  it('looks once at a time, however fast they come, lets each answer count, and looks once more after the last', async () => {
    const {conversationTells, events, answer, fullState} = await opened()
    for (let i = 0; i < 50; i++) conversationTells('c', `$${i}`)
    expect(fullState).toHaveBeenCalledOnce()
    await answer(0, pointer('b', '$2'))
    expect(events(), 'although more came meanwhile').toEqual(['$2'])
    for (let i = 0; i < 50; i++) conversationTells('c', `$${i}`)
    expect(fullState, 'not at once').toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1000)
    expect(fullState).toHaveBeenCalledTimes(2)
    conversationTells('c')
    await answer(1, pointer('b', '$7'))
    expect(events()).toEqual(['$7'])
    await vi.advanceTimersByTimeAsync(2000)
    await answer(2, pointer('b', '$8'))
    expect(events(), 'once more after the last').toEqual(['$8'])
    await vi.advanceTimersByTimeAsync(600_000)
    expect(fullState).toHaveBeenCalledTimes(3)
  })

  it('doesn’t ask the server twice at a time when the engine answers in between', async () => {
    vi.useFakeTimers()
    const {extensions, eventsRaw, fullState, conversationTells} = start()
    const ofEngine = later(eventsRaw)
    later(fullState)
    extensions.open(ROOM)
    conversationTells('a')
    ofEngine[0]([pointer('a')])
    await vi.advanceTimersByTimeAsync(2000)
    conversationTells('a')
    expect(fullState).toHaveBeenCalledOnce()
  })

  it('asks within a second for one that isn’t on the screen, too, although another look was planned for later', async () => {
    const {extensions, conversationTells, listTells, answer, events, fullState} = await opened()
    conversationTells('a')
    extensions.open('!other:x')
    await answer(0, pointer('b', '$2'))
    listTells()
    conversationTells('b')
    await vi.advanceTimersByTimeAsync(0)
    expect(events()).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    expect(fullState).toHaveBeenCalledTimes(2)
  })

  it.each([[true], [false]])('looks a minute after the first message, however many follow, and whether the conversation is open or not: %s', async isOpen => {
    const {extensions, conversationTells, listTells, answer, fullState} = await opened()
    conversationTells('a', '$1')
    if (!isOpen) extensions.open('!other:x')
    await answer(0, pointer('a'))
    for (let s = 0; s < 70; s += 10) {
      listTells()
      await vi.advanceTimersByTimeAsync(10_000)
    }
    expect(fullState).toHaveBeenCalledTimes(2)
  })

  it('asks nothing for an open conversation that has none, whatever is written there', async () => {
    const {conversationTells, listTells, answer, fullState} = await opened()
    conversationTells('a')
    await answer(0)
    listTells()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(fullState).toHaveBeenCalledOnce()
  })

  it('asks nothing for a conversation that has none and isn’t open', async () => {
    const {extensions, conversationTells, listTells, answer, fullState} = await opened()
    conversationTells('a')
    await answer(0)
    extensions.open('!other:x')
    conversationTells('c', '$9')
    listTells()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(fullState).toHaveBeenCalledOnce()
  })

  it('asks no more once achat is closed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {extensions, eventsRaw, fullState, conversationTells, dispose} = start()
    vi.useFakeTimers()
    const [ofEngine, ofServer] = [later(eventsRaw), vi.fn()]
    extensions.open(ROOM)
    fullState.mockImplementation(async () => { ofServer(); throw new Error('closed') })
    dispose()
    ofEngine[0]([pointer('a')])
    conversationTells('a')
    await vi.advanceTimersByTimeAsync(600_000)
    expect(ofServer.mock.calls.length).toBeLessThanOrEqual(1)
  })
})

it('has none where this person isn’t in the room any more, whatever is answered, and stops asking', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {extensions, fullState, eventsRaw, events, leave} = start()
  eventsRaw.mockResolvedValue([pointer('a')])
  extensions.open(ROOM)
  await vi.advanceTimersByTimeAsync(0)
  expect(events()).toEqual(['$1'])
  leave()
  expect(events()).toEqual([])
  fullState.mockResolvedValueOnce([pointer('a', '$2')]).mockRejectedValue(new Error('forbidden'))
  await extensions.current(ROOM)
  expect(events()).toEqual([])
  await vi.advanceTimersByTimeAsync(600_000)
  expect(fullState.mock.calls.length).toBeLessThanOrEqual(2)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('asks anew what a conversation has that this person comes back to, and doesn’t go by what it had', async () => {
  const {extensions, eventsRaw, fullState, events, listTells, leave, comeBack} = start()
  eventsRaw.mockResolvedValue([pointer('a')])
  const [before, after] = [Promise.withResolvers<unknown[]>(), Promise.withResolvers<unknown[]>()]
  fullState.mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise)
  extensions.open(ROOM)
  await settle()
  expect(events()).toEqual(['$1'])
  extensions.open('!other:x')
  void extensions.current(ROOM)
  leave()
  listTells('!other:x')
  await settle()
  comeBack()
  listTells()
  await settle()
  expect(events()).toEqual([])
  before.resolve([pointer('a')])
  await settle()
  expect(events(), 'asked before that').toEqual([])
  after.resolve([pointer('b', '$2')])
  await settle()
  expect(events()).toEqual(['$2'])
})

describe('what the engine says', () => {
  afterEach(() => void vi.useRealTimers())

  it.each([[true], [false]])('is looked up at the server a minute after it said that there is one, also if the conversation isn’t open any more: %s', async isOpen => {
    vi.useFakeTimers()
    const {extensions, eventsRaw, fullState, events} = start()
    const ofEngine = later(eventsRaw)
    extensions.open(ROOM)
    if (!isOpen) extensions.open('!other:x')
    ofEngine[0]([pointer('a')])
    ofEngine[1]?.([])
    await vi.advanceTimersByTimeAsync(59_000)
    expect([events(), fullState.mock.calls.length]).toEqual([['$1'], 0])
    await vi.advanceTimersByTimeAsync(2000)
    expect([events(), fullState.mock.calls.length]).toEqual([[], 1])
  })

  it('isn’t looked up if there is none', async () => {
    vi.useFakeTimers()
    const {extensions, fullState, listTells} = start()
    extensions.open(ROOM)
    listTells()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(fullState).not.toHaveBeenCalled()
  })
})

it('asks the engine once more after the last news, if more came while it was asked', async () => {
  const {extensions, eventsRaw, events, listTells} = start()
  const answers = later(eventsRaw)
  extensions.open(ROOM)
  listTells()
  listTells()
  expect(answers).toHaveLength(1)
  answers[0]([pointer('a', '$old')])
  await settle()
  answers[1]([pointer('a', '$new')])
  await settle()
  expect([events(), answers.length]).toEqual([['$new'], 2])
})

describe('after a gap in syncing', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })
  /** The engine goes on giving what it had. */
  const opened = async () => {
    const all = start()
    all.eventsRaw.mockResolvedValue([pointer('a', '$old')])
    all.fullState.mockResolvedValue([pointer('a', '$new'), {type: 'm.room.topic', state_key: '', sender: '@ann:x', content: {event: '$no'}}])
    all.extensions.open(ROOM)
    await settle()
    expect(all.events()).toEqual(['$old'])
    return all
  }

  it('asks the server, once, and never the engine again', async () => {
    const {events, fullState, eventsRaw, gap, listTells, conversationTells} = await opened()
    gap()
    await settle()
    expect(events()).toEqual(['$new'])
    listTells() // as with every message
    await settle()
    expect(fullState).toHaveBeenCalledOnce()
    expect(eventsRaw).toHaveBeenCalledOnce()
    fullState.mockResolvedValue([pointer('a', '$old')])
    conversationTells('a', '$old')
    await vi.waitFor(() => expect(events(), 'also when the room goes back to an earlier version').toEqual(['$old']), 2000)
  })

  it('asks at once for one that carries something and isn’t on the screen, because that goes on running', async () => {
    for (const happens of ['gap', 'offline'] as const) {
      const {extensions, eventsRaw, events, fullState, gap, offlineAndBack} = await opened()
      eventsRaw.mockResolvedValue([])
      extensions.open('!third:x')
      await settle()
      if (happens === 'gap') gap()
      else offlineAndBack()
      await settle()
      expect(events()).toEqual(['$new'])
      expect(fullState.mock.calls.length).toBe(1)
    }
  })

  it('goes on asking now and then about one that’s running and isn’t on the screen, also if the server didn’t answer', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {extensions, eventsRaw, events, fullState, gap, listTells, dispose} = start()
    eventsRaw.mockResolvedValueOnce([pointer('a', '$old')]).mockResolvedValue([])
    fullState.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([pointer('a', '$new')])
    extensions.open(ROOM)
    await vi.advanceTimersByTimeAsync(1)
    extensions.open('!third:x')
    gap()
    await vi.advanceTimersByTimeAsync(1)
    expect(events()).toEqual(['$old'])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(events(), 'tried again').toEqual(['$new'])
    fullState.mockClear().mockResolvedValue([{...pointer('a'), content: {}}])
    await vi.advanceTimersByTimeAsync(600_000)
    expect(fullState, 'nothing happened there').not.toHaveBeenCalled()
    for (let i = 0; i < 50; i++) listTells()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(events(), 'removed').toEqual([])
    expect(fullState, 'not for every message').toHaveBeenCalledOnce()
    listTells()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fullState, 'nor for one that carries nothing').toHaveBeenCalledOnce()
    dispose()
  })

  it('asks for a room when it’s opened, if the gap was in another or nobody can tell', async () => {
    for (const happens of ['gap', 'offline'] as const) {
      const {extensions, events, fullState, gap, offlineAndBack} = await opened()
      if (happens === 'gap') gap('!other:x')
      else offlineAndBack()
      await settle()
      expect(fullState, 'the open conversation would have told').not.toHaveBeenCalled()
      extensions.open('!third:x')
      extensions.open(ROOM)
      await settle()
      expect(events('!third:x')).toEqual(['$new'])
      expect(events()).toEqual(['$new'])
    }
  })

  it('doesn’t count coming online for the first time', async () => {
    const {emit, extensions, fullState} = await opened()
    for (const state of ['syncing', 'live', 'syncing', 'live']) emit({type: 'sync_status', state})
    extensions.open(ROOM)
    expect(fullState).not.toHaveBeenCalled()
  })

  it('isn’t kept from the server’s answer by an older one of the engine', async () => {
    const all = start()
    const [ofEngine, ofServer] = [later(all.eventsRaw), later(all.fullState)]
    all.extensions.open(ROOM)
    all.gap()
    ofServer[0]([{...pointer('a'), content: {}}])
    ofEngine[0]([pointer('a', '$old')])
    await settle()
    expect(all.events()).toEqual([])
  })

  it('tries again after a while if the server didn’t answer', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {events, extensions, fullState, eventsRaw, gap, listTells, dispose} = start()
    eventsRaw.mockResolvedValue([pointer('a', '$old')])
    fullState.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([pointer('a', '$new')])
    extensions.open('!behind:x')
    extensions.open(ROOM)
    await vi.advanceTimersByTimeAsync(1)
    gap()
    await vi.advanceTimersByTimeAsync(1)
    for (let i = 0; i < 10; i++) listTells()
    expect(fullState).toHaveBeenCalledOnce()
    eventsRaw.mockRejectedValue(new Error('offline'))
    listTells('!behind:x') // and that fails too, which must not get in the way
    await vi.advanceTimersByTimeAsync(30_000)
    expect(events()).toEqual(['$new'])
    dispose()
  })
})

it('says who sent the code and who added it, if that’s someone else', async () => {
  expect(await start().extensions.load(ROOM, code)).toEqual({source: 'export default 1', name: null, hash: createHash('sha256').update('export default 1').digest('hex'), size: 16, writtenBy: 'ann', writer: {id: '@ann:x', mine: true}, encrypted: false, addedBy: null, mayStillChange: true, trustIssue: null, version: expect.any(String), after: null, afterId: null, isAsWritten: false})
  expect(await start().extensions.load(ROOM, {...code, addedBy: '@bob:x'})).toMatchObject({writtenBy: 'ann', addedBy: 'bob', mayStillChange: true})
  expect(await start({event: {sender: '@bob:x'}}).extensions.load(ROOM, code)).toMatchObject({writer: {id: '@bob:x', mine: false}})
})

it.each([['@cat:x', '@ann:x'], ['@ann:x', '@cat:x'], ['@left:x', '@ann:x'], ['@ann:x', '@left:x']])('says so if %s, who sent it, or %s, who added it, may not any more', async (sender, addedBy) => {
  const {extensions} = start({event: {sender}})
  expect((await extensions.load(ROOM, {...code, addedBy})).mayStillChange).toBe(false)
})

it('warns about code that isn’t encrypted in a room that is', async () => {
  expect(await start({encrypted: true}).extensions.load(ROOM, code)).toMatchObject({trustIssue: {level: 'warning'}, encrypted: true})
})

it('says so if you haven’t verified whoever sent the code', async () => {
  const load = (state: unknown) => start({encrypted: true, verified: state}).extensions.load(ROOM, code)
  expect((await load({Unverified: 'UnverifiedIdentity'})).trustIssue).toEqual({text: 'You haven’t verified this person', level: 'note'})
  expect((await load('Verified')).trustIssue).toBeNull()
})

it.each([[{}], [{content: null}], [{content: {body: 'x'}}], [{content: {'dev.achat.extension': {source: 7}}}]])('has no code when the message is %j', async event => {
  const {extensions} = start({event: {content: {}, ...event}})
  await expect(extensions.load(ROOM, code)).rejects.toThrow('achat can’t read its code')
})

it('sends the code as a message, lets the room point to it, and is done once that shows', async () => {
  const {extensions, events, changed, fullState, sendEvent, sendRawEvent} = start()
  const answers = later(fullState)
  let [done, shown] = [false, () => {}]
  changed.mockImplementation(() => new Promise(resolve => { shown = resolve }))
  const adding = extensions.put(ROOM, {name: 'Links', source: 'x'}, 'a').then(() => { done = true })
  await settle()
  expect(sendRawEvent.mock.calls[0][0]).toMatchObject({room_id: ROOM, event_type: 'm.room.message', content: {msgtype: 'm.notice', 'dev.achat.extension': {source: 'x'}}})
  expect(sendEvent).toHaveBeenLastCalledWith({room_id: ROOM, event_type: TYPE, state_key: 'a', content: {event: '$sent'}})
  answers[0]([pointer('a', '$sent')])
  await settle()
  expect(events()).toEqual(['$sent'])
  expect(done).toBe(false)
  shown()
  await adding
  fullState.mockResolvedValue([{...pointer('a'), content: {}}])
  changed.mockResolvedValue()
  await extensions.remove(ROOM, 'a')
  expect(sendEvent).toHaveBeenLastCalledWith({room_id: ROOM, event_type: TYPE, state_key: 'a', content: {}})
  expect(events()).toEqual([])
})

it('says in the message itself which version it comes after, by what that one says and not by its id', async () => {
  const {extensions, fullState, sendEvent, sendRawEvent} = start()
  takesWhatIsSent({sendEvent, fullState})
  const sent = () => (sendRawEvent.mock.lastCall as unknown as [{content: Record<string, unknown>}])[0].content['dev.achat.extension']
  fullState.mockResolvedValueOnce([pointer('a', '$first')])
  await extensions.current(ROOM)
  const {version} = await extensions.load(ROOM, code)
  await extensions.put(ROOM, {name: 'Links', source: 'x'}, 'a')
  expect(sent()).toEqual({id: 'a', source: 'x', after: version, afterId: '$first'})
  await extensions.put(ROOM, {name: 'Other', source: 'y'})
  expect(sent()).toEqual({id: expect.any(String), source: 'y'})
})

it('tells versions apart by their extension, their code and what came before, and takes only text for that', async () => {
  const loaded = (source: string, after?: unknown, id: unknown = code.id) => start({event: {content: {'dev.achat.extension': {id, source, after}}}}).extensions.load(ROOM, code)
  const [first, second, again, strange, other] = [await loaded('a'), await loaded('b', 'v'), await loaded('a', 'v'), await loaded('a', 7), await loaded('b', 'v', 'another')]
  expect([first.after, second.after, strange.after, other.after]).toEqual([null, 'v', null, null])
  expect(new Set([first, second, again, other].map(({version}) => version)).size).toBe(4)
  expect(strange.version).toBe(first.version)
})

it('knows a message that’s nothing but what achat writes, from any that was passed on with something in it', async () => {
  const named = '/** @name Links */'
  const {extensions, fullState, sendEvent, sendRawEvent} = start()
  takesWhatIsSent({sendEvent, fullState})
  await extensions.put(ROOM, {name: 'Links', source: named})
  await extensions.put(ROOM, {name: 'Links', source: named}, extensions.list(ROOM)[0].id)
  const [first, second] = (sendRawEvent.mock.calls as unknown as [{content: Record<string, unknown>}][]).map(([{content}]) => content)
  const isAsWritten = async (content: object) => (await start({event: {content}}).extensions.load(ROOM, code)).isAsWritten
  expect([await isAsWritten(first), await isAsWritten(second), await isAsWritten({...first, 'm.mentions': {}})]).toEqual([true, true, true])
  expect([first.body, second.body]).toEqual([
    'Shared the extension “Links” with this chat. In achat, everyone can look at it and decide whether to turn it on.',
    'Shared a new version of the extension “Links” with this chat. In achat, everyone can look at it and decide whether to update.',
  ])
  const sentBefore = ['Added', 'Changed'].map(did => `${did} the extension “Links” of this conversation. Everyone who uses achat can look at its code and turn it on for themselves.`)
  for (const body of sentBefore) expect(await isAsWritten({...second, body}), body).toBe(true)
  const others = [{body: sentBefore[0].replace('Links', 'Other')}, {body: 'Look at this'}, {'m.mentions': {user_ids: ['@ann:x']}}, {msgtype: 'm.text'}, {forwarded: {by: '@bob:x'}}, {format: 'org.matrix.custom.html', formatted_body: 'x'}, {body: (first.body as string).replace('Links', 'Other')}]
  for (const other of others) expect(await isAsWritten({...first, ...other}), JSON.stringify(other)).toBe(false)
})

describe('pictures of an extension', () => {
  const NAMED = '/** @name Links */'
  /** What's sent for this code, and how it's read. */
  const sent = async (source: string, captions: readonly string[]) => {
    const pictures = await Promise.all(captions.map((caption, i) => pictureOf(new Uint8Array([i]), `mxc://one.example/${i}`, {caption})))
    const room = start()
    takesWhatIsSent(room)
    const onLeftOut = vi.fn()
    const {id, version} = await room.extensions.put(ROOM, {name: 'Links', source, pictures}, undefined, undefined, {onLeftOut})
    const [[{content}]] = room.sendRawEvent.mock.calls as unknown as [[{content: Record<string, Record<string, unknown>>}]]
    const read = await start({event: {content}, server: room.server}).extensions.load(ROOM, {...code, id})
    return {pictures, field: content['dev.achat.extension'], id, version, read, left: onLeftOut.mock.calls}
  }

  it('stand beside the code in its message, and change neither its version nor that it’s only what achat writes', async () => {
    const {pictures, field, id, version, read} = await sent(NAMED, ['Seeds', 'More'])
    expect(field).toEqual({id, source: NAMED, pictures})
    expect(read).toMatchObject({pictures, version, hash: createHash('sha256').update(NAMED).digest('hex'), isAsWritten: true})
    const without = {id, source: NAMED}
    expect(await start({event: {content: {'dev.achat.extension': without}}}).extensions.look(ROOM, {...code, id})).toMatchObject({version})
    const odd = await start({event: {content: {'dev.achat.extension': {...without, pictures: [{url: 'https://x'}, 7]}}}}).extensions.load(ROOM, {...code, id})
    expect([odd.source, odd.version, 'pictures' in odd]).toEqual([NAMED, version, false])
  })

  it('are the first to go if the message gets too long, and come along again where the code is a file', async () => {
    const captions = Array(4).fill('x'.repeat(200)) as string[]
    const codeOf = (length: number) => `${NAMED}//${'x'.repeat(length)}`
    const [tight, long] = [await sent(codeOf(44_000), captions), await sent(codeOf(50_000), captions)]
    expect(tight.field).toEqual({id: tight.id, source: codeOf(44_000)})
    expect([tight.left, long.left]).toEqual([[['long']], []])
    expect(long.field).toMatchObject({name: 'Links', file: {size: 50_020}, pictures: long.pictures})
    expect(long.read).toMatchObject({source: codeOf(50_000), isAsWritten: true, pictures: long.pictures})
  })
})

it('says when a version was sent, and that it’s the first only if its message says so', async () => {
  const named = '/** @name Links */'
  const {extensions, fullState, sendEvent, sendRawEvent} = start()
  takesWhatIsSent({sendEvent, fullState})
  const {id} = await extensions.put(ROOM, {name: 'Links', source: named})
  await extensions.put(ROOM, {name: 'Links', source: named}, id)
  const [first, second] = (sendRawEvent.mock.calls as unknown as [{content: Record<string, unknown>}][]).map(([{content}]) => content)
  const about = async (content: Record<string, unknown>, over: object = {}) => {
    const {isFirst, sentAt} = await start({event: {content, ...over}}).extensions.look(ROOM, {...code, id})
    return [isFirst, sentAt]
  }
  expect(await about(first, {origin_server_ts: 7})).toEqual([true, 7])
  expect(await about({...first, body: 'Added the extension “Links” of this conversation. Everyone who uses achat can look at its code and turn it on for themselves.'}, {origin_server_ts: 'x'})).toEqual([true, undefined])
  expect(second.body).toContain('Shared a new version of')
  const {after: _, ...unnamed} = second[FIELD] as Record<string, unknown> // eslint-disable-line @typescript-eslint/no-unused-vars
  for (const content of [second, {...second, [FIELD]: unnamed}, {...second, body: first.body}, {...first, [FIELD]: {...first[FIELD] as object, id: 'other'}}]) expect(await about(content)).toEqual([undefined, undefined])
})

it('knows which extension a message put there, without asking about any that says something else', async () => {
  const body = 'Shared a new version of the extension “Links” with this chat. In achat, everyone can look at it and decide whether to update.'
  const former = 'Changed the extension “Links” of this conversation. Everyone who uses achat can look at its code and turn it on for themselves.'
  const ask = async (message: object = {}, field: unknown = {id: 'a', source: 'x'}) => {
    const {extensions, eventSource} = start({event: {content: {[FIELD]: field}}})
    const about = {kind: 'm.notice', roomId: ROOM, eventId: '$1', body, ...message}
    const found = [await extensions.putBy(about), await extensions.putBy(about)]
    return [...found, eventSource.mock.calls.length]
  }
  expect([await ask(), await ask({body: former})]).toEqual([['a', 'a', 1], ['a', 'a', 1]])
  for (const other of [{body: 'Shared a picture'}, {kind: 'm.text'}, {eventId: null}]) expect(await ask(other), JSON.stringify(other)).toEqual([null, null, 0])
  for (const field of [null, 7, {id: 7}, {id: 'not one'}]) expect(await ask({}, field)).toEqual([null, null, 1])
  const {extensions, eventSource} = start({event: {content: {[FIELD]: {id: 'a'}}}})
  eventSource.mockRejectedValueOnce(new Error('offline'))
  const about = {kind: 'm.notice', roomId: ROOM, eventId: '$1', body}
  await expect(extensions.putBy(about)).rejects.toThrow('offline')
  expect(await extensions.putBy(about), 'asked again').toBe('a')
})

it('looks up only a few messages at once', async () => {
  const body = 'Shared a new version of the extension “Links” with this chat. In achat, everyone can look at it and decide whether to update.'
  const {extensions, eventSource} = start()
  let answer = () => {}
  const answered = new Promise<void>(resolve => { answer = resolve })
  eventSource.mockImplementation(async () => {
    await answered
    return {source: JSON.stringify({content: {[FIELD]: {id: 'a'}}})}
  })
  const all = Array.from({length: 30}, (_, i) => extensions.putBy({kind: 'm.notice', roomId: ROOM, eventId: `$${i}`, body}))
  await settle()
  expect(eventSource).toHaveBeenCalledTimes(3)
  answer()
  expect(new Set(await Promise.all(all))).toEqual(new Set(['a']))
})

it('gives the code with what the message says, unless that’s a file', async () => {
  const look = (content: object) => start({event: {content}}).extensions.look(ROOM, code)
  expect((await look({[FIELD]: {source: 'export default 1'}})).source).toBe('export default 1')
  expect('source' in await look({[FIELD]: {name: 'Links', file: {hash: 'a'.repeat(64), size: 9, url: 'mxc://x/y'}}})).toBe(false)
})

it('goes by one’s own change also while it can’t be read back, and looks again', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {extensions, eventsRaw, fullState, events} = start()
  eventsRaw.mockResolvedValue([pointer('a'), pointer('b', '$2')])
  extensions.open(ROOM)
  await vi.advanceTimersByTimeAsync(0)
  extensions.open('!other:x')
  fullState.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([pointer('b', '$3')])
  await expect(extensions.remove(ROOM, 'a')).rejects.toThrow('That’s done')
  expect(events()).toEqual(['$2'])
  await vi.advanceTimersByTimeAsync(30_000)
  expect(events()).toEqual(['$3'])
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('says so when it was added but can’t be read back', async () => {
  const {extensions, fullState} = start()
  fullState.mockRejectedValue(new Error('offline'))
  await expect(extensions.put(ROOM, {name: 'Links', source: 'x'})).rejects.toThrow('That’s done, but')
})

it('adds one extension, not two, when someone tries again after an error', async () => {
  const {extensions, fullState, sendEvent} = start()
  takesWhatIsSent({sendEvent, fullState})
  fullState.mockRejectedValueOnce(new Error('offline'))
  await expect(extensions.put(ROOM, {name: 'Links', source: 'x'})).rejects.toThrow('That’s done, but')
  await extensions.put('!other:x', {name: 'Links', source: 'x'})
  await extensions.put(ROOM, {name: 'Links', source: 'x'})
  await extensions.put(ROOM, {name: 'Links', source: 'x'})
  const [first, , again, another] = (sendEvent.mock.calls as unknown as [{state_key: string}][]).map(([{state_key}]) => state_key)
  expect(again).toBe(first)
  expect(another, 'the same code again, on purpose').not.toBe(first)
})

it('sends no second message when trying again after the chat couldn’t be told of the first, unless there’s another version by then', async () => {
  const {extensions, fullState, sendEvent, sendRawEvent} = start()
  fullState.mockResolvedValue([pointer('a')])
  const seen = await extensions.current(ROOM)
  const put = async (source = 'x') => extensions.put(ROOM, {name: 'Links', source}, 'a', await extensions.current(ROOM))
  sendRawEvent.mockResolvedValueOnce('$first').mockResolvedValueOnce('$other code').mockResolvedValueOnce('$after theirs')
  sendEvent.mockRejectedValue(new Error('offline'))
  await expect(put()).rejects.toThrow('offline')
  await expect(put('y')).rejects.toThrow('offline')
  fullState.mockResolvedValue([pointer('a', '$theirs', '@bob:x')])
  await expect(put()).rejects.toThrow('offline')
  fullState.mockResolvedValue([pointer('a')])
  expect(await extensions.current(ROOM)).toEqual(seen)
  takesWhatIsSent({sendEvent, fullState})
  const onOut = vi.fn()
  const added = await extensions.put(ROOM, {name: 'Links', source: 'x'}, 'a', seen, {onOut})
  expect([added.eventId, sendRawEvent.mock.calls.length, onOut.mock.calls.length]).toEqual(['$first', 3, 1])
  sendRawEvent.mockResolvedValueOnce('$again')
  fullState.mockResolvedValue([pointer('a')])
  expect((await put()).eventId, 'the same code again, on purpose').toBe('$again')
})

it('sends it again when trying again if the first message was deleted, or had pictures that aren’t to go along any more', async () => {
  const {extensions, fullState, sendEvent, sendRawEvent, eventSource} = start()
  fullState.mockResolvedValue([pointer('a')])
  const seen = await extensions.current(ROOM)
  let nth = 0
  sendRawEvent.mockImplementation(async () => `$sent${++nth}`)
  sendEvent.mockRejectedValue(new Error('offline'))
  const put = (pictures?: readonly Awaited<ReturnType<typeof pictureOf>>[]) => extensions.put(ROOM, {name: 'Links', source: 'x', pictures}, 'a', seen)
  await expect(put([await pictureOf(new Uint8Array([1]))])).rejects.toThrow('offline')
  await expect(put()).rejects.toThrow('offline')
  expect(JSON.stringify(sendRawEvent.mock.calls.map(([sent]) => sent).at(-1))).not.toContain('pictures')
  const usual = eventSource.getMockImplementation()!
  eventSource.mockImplementation(async asked => (asked.event_id === '$sent2' ? {source: JSON.stringify({sender: '@ann:x', content: {}}), encrypted: false} : usual(asked)))
  takesWhatIsSent({sendEvent, fullState})
  expect((await put()).eventId).toBe('$sent3')
})

it.each([
  ['a level of its own', 50, {[TYPE]: 60}, false], ['that level reached', 60, {[TYPE]: 60}, true], ['none, so as for most settings', 0, {}, false],
  ['one for the name only', 0, {'m.room.name': 0, 'm.room.topic': 0, 'm.room.avatar': 0}, false], ['one that everybody has', 0, {[TYPE]: 0, 'm.room.name': 50}, true],
])('knows who may change them by what the server asks: %s', async (_, level, needed, may) => {
  expect(await start({level, needed}).extensions.mayChange(ROOM)).toBe(may)
})

it('leaves somebody else’s version that came while the code was being sent', async () => {
  const {extensions, fullState, sendEvent, sendRawEvent} = start()
  fullState.mockResolvedValue([pointer('a')])
  const seen = await extensions.current(ROOM)
  sendRawEvent.mockImplementationOnce(async () => {
    fullState.mockResolvedValue([pointer('a', '$theirs', '@bob:x')])
    return '$sent'
  })
  await expect(extensions.put(ROOM, {name: 'Links', source: 'x'}, 'a', seen)).rejects.toThrow('Someone else changed this chat’s extensions at the same moment')
  expect(sendEvent).not.toHaveBeenCalled()
  sendEvent.mockImplementationOnce(async () => {})
  await expect(extensions.put(ROOM, {name: 'Links', source: 'x'}, 'a'), 'theirs came right after ours').rejects.toThrow('Someone else changed this chat’s extensions at the same moment')
  takesWhatIsSent({sendEvent, fullState})
  expect(await extensions.put(ROOM, {name: 'Links', source: 'x'}, 'a', await extensions.current(ROOM))).toMatchObject({id: 'a', eventId: '$sent'})
  expect(sendEvent).toHaveBeenCalledTimes(2)
})

describe('code that’s too long for a message', () => {
  const LONG = `/** @name Links */ // ${'é'.repeat(23_000)}`
  const sentBy = ({sendRawEvent}: ReturnType<typeof start>) => (sendRawEvent.mock.calls as unknown as [{content: Record<string, unknown>}][]).map(([{content}]) => content)
  const put = async (over: Parameters<typeof start>[0] = {}) => {
    const room = start(over)
    takesWhatIsSent(room)
    const added = await room.extensions.put(ROOM, {name: 'Links', source: LONG})
    return {...room, added, content: sentBy(room)[0]}
  }
  const reading = (content: object, server: ReturnType<typeof keepFiles>) => start({event: {content}, server}).extensions

  it.each([[true, 'file'], [null, 'file'], [false, 'url']] as const)('goes as a file, which the server can read only if the conversation is known not to be encrypted: %s', async (encrypted, field) => {
    const {content, server, added} = await put({encrypted})
    expect(content).toMatchObject({msgtype: 'm.notice', body: expect.stringContaining('“Links”')})
    expect(content['dev.achat.extension']).toEqual({id: added.id, name: 'Links', file: {hash: expect.any(String), size: 46_022, [field]: expect.anything()}})
    expect(Buffer.from([...server.files.values()][0]).includes('@name')).toBe(encrypted === false)
    const read = await reading(content, server).load(ROOM, {...code, id: added.id})
    expect(read).toMatchObject({source: LONG, version: added.version, isAsWritten: true})
  })

  it('isn’t fetched to say which version it is, so the next one names it also once its file is gone', async () => {
    const first = await put()
    first.server.files.clear()
    const room = start({event: {content: first.content}, server: first.server})
    takesWhatIsSent(room)
    room.fullState.mockResolvedValueOnce([pointer('a')])
    await room.extensions.current(ROOM)
    await room.extensions.put(ROOM, {name: 'Links', source: 'short'}, 'a')
    const {version} = await room.extensions.look(ROOM, code)
    expect(sentBy(room)[0]['dev.achat.extension']).toEqual({id: 'a', source: 'short', after: version, afterId: '$1'})
    expect(room.server.getFile).not.toHaveBeenCalled()
    await expect(room.extensions.load(ROOM, code)).rejects.toThrow('doesn’t have its code any more')
  })

  it('has none if the file is other code than the message says, or the message makes no sense', async () => {
    const {content, server} = await put()
    const extension = content['dev.achat.extension'] as {file: object}
    const other = await put({server})
    server.files.set((extension.file as {url: string}).url, server.files.get(((other.content['dev.achat.extension'] as typeof extension).file as {url: string}).url)!.map(byte => byte ^ 1))
    await expect(reading(content, server).load(ROOM, code)).rejects.toThrow('doesn’t match its message')
    await expect(reading({'dev.achat.extension': {...extension, name: 'Other'}}, (await put()).server).load(ROOM, code)).rejects.toThrow('doesn’t match its message')
    for (const file of [7, {...extension.file, hash: 'x'}, {...extension.file, url: 'https://elsewhere.example/x'}]) await expect(reading({'dev.achat.extension': {...extension, file}}, server).load(ROOM, code)).rejects.toThrow('achat can’t read its code')
  })

  it('can be called off until others can see it, and says when that is', async () => {
    const {extensions, sendRawEvent, server} = start()
    const over = new AbortController()
    server.putFile.mockImplementationOnce(async () => {
      over.abort(new Error('called off'))
      return 'mxc://one.example/late'
    })
    const onOut = vi.fn(() => expect(sendRawEvent).not.toHaveBeenCalled())
    await expect(extensions.put(ROOM, {name: 'Links', source: LONG}, undefined, undefined, {signal: over.signal, onOut})).rejects.toThrow('called off')
    expect([sendRawEvent.mock.calls.length, onOut.mock.calls.length]).toEqual([0, 0])
    await extensions.put(ROOM, {name: 'Links', source: LONG}, undefined, undefined, {onOut}).catch(() => {}) // the message is out, and nothing here brings it back
    expect(onOut).toHaveBeenCalledOnce()
  })

  it('is refused before anything is sent if it’s longer than achat takes', async () => {
    const {extensions, sendRawEvent, server} = start()
    await expect(extensions.put(ROOM, {name: 'Links', source: 'x'.repeat(50_000_001)})).rejects.toThrow('50.1 MB. The limit is 50 MB.')
    expect([sendRawEvent.mock.calls.length, server.putFile.mock.calls.length]).toEqual([0, 0])
  })
})

describe('letting everyone', () => {
  /** A room with these rules, as the server and this device have them. */
  const room = (rules: Record<string, unknown>, {own = 100, mayChangeRoles = true, encrypted = false, closed = false} = {}) => {
    const levels: Record<string, unknown> = {state_default: 50, users_default: 0, users: {'@ann:x': 100}, events: {}, ...rules}
    /** As the engine reads it. */
    const read = ({events, state_default: others = 50, users_default: usual = 0, events_default: send = 0} = state[0].content) => ({events: Object.fromEntries(Object.entries(events ?? {}).map(([type, level]) => [type, Number(level)])), state_default: Number(others), users_default: Number(usual), events_default: Number(send)})
    const state = [{type: 'm.room.power_levels', state_key: '', content: levels}]
    const sendEvent = vi.fn(async ({content}: {content: typeof levels}) => {
      state[0].content = content
    })
    const powerLevels = vi.fn(async () => read())
    const {engine} = fakeEngine({
      room_state: {fullState: async () => state, sendEvent},
      members: {permissions: async () => ({own_power_level: own, can_change_power_levels: mayChangeRoles}), powerLevels, member: async () => ({power_level: 50})},
    })
    const core = {engine, userId: '@ann:x', rooms: () => [{room_id: ROOM, encrypted, is_tombstoned: closed}], onDispose: () => {}, onGap: () => {}, onState: () => {}} as unknown as ChatCore
    return {...createRoomExtensions(core), powerLevels, read, sendEvent, setRole: createRoomSettings(core).setRole, now: () => state[0].content}
  }
  const RULES = {events: {'m.room.name': 50}, kick: 75, 'org.example.own': {a: 1}}

  it('changes only that, and takes it back', async () => {
    const {forEveryone, setForEveryone, now} = room(RULES)
    expect(await forEveryone(ROOM)).toEqual({isOn: false, mayDecide: true})
    await setForEveryone(ROOM, true)
    expect(now()).toEqual({state_default: 50, users_default: 0, users: {'@ann:x': 100}, ...RULES, events: {'m.room.name': 50, [TYPE]: 0}})
    expect((await forEveryone(ROOM)).isOn).toBe(true)
    await setForEveryone(ROOM, false)
    expect(now().events).toEqual({'m.room.name': 50, [TYPE]: 50})
    expect((await forEveryone(ROOM)).isOn).toBe(false)
  })
  it.each([
    ['newcomers have a level', {users_default: 10}, 10, 50], ['everyone may change settings', {state_default: 0}, 0, 50], ['only admins may change settings', {state_default: 100}, 0, 100],
    ['everyone is a moderator', {users_default: 50}, 50, 100], ['nothing is said', {state_default: undefined, users_default: undefined, events: undefined}, 0, 50], ['levels are text', {state_default: '75', users_default: '5'}, 5, 75],
  ])('goes by the rules of a room where %s', async (_, rules, on, off) => {
    const {forEveryone, setForEveryone, now} = room(rules)
    await setForEveryone(ROOM, true)
    expect(now().events).toEqual({[TYPE]: on})
    await setForEveryone(ROOM, false)
    expect(now().events).toEqual({[TYPE]: off})
    expect((await forEveryone(ROOM)).isOn).toBe(false)
  })
  it.each([
    ['who may not change roles', {}, {own: 50, mayChangeRoles: false}], ['who has less than it takes now', {events: {[TYPE]: 100}}, {own: 50}], ['who has less than it takes afterwards', {state_default: 0}, {own: 25}],
    ['where everyone is an admin', {users_default: 100}, {}], ['where only some may write', {events_default: 50}, {}], ['where only some may write encrypted messages', {events: {'m.room.encrypted': 50}}, {encrypted: true}], ['in a closed room', {}, {closed: true}],
  ])('isn’t up to somebody %s', async (_, rules, who) => {
    expect((await room(rules, who).forEveryone(ROOM)).mayDecide).toBe(false)
  })
  it('can be taken back where only some may write, and is on with any level that everyone has', async () => {
    expect(await room({events_default: 50, users_default: 10, events: {[TYPE]: 0}}).forEveryone(ROOM)).toEqual({isOn: true, mayDecide: true})
  })
  it('ends only once this device knows of it', async () => {
    vi.useFakeTimers()
    const {setForEveryone, powerLevels, read, sendEvent} = room({})
    const before = read()
    powerLevels.mockResolvedValue(before)
    const ended = vi.fn()
    void setForEveryone(ROOM, true).then(ended)
    await vi.advanceTimersByTimeAsync(1000)
    expect(sendEvent).toHaveBeenCalledOnce()
    expect(ended).not.toHaveBeenCalled()
    powerLevels.mockImplementation(async () => read())
    await vi.advanceTimersByTimeAsync(1000)
    expect(ended).toHaveBeenCalled()
    vi.useRealTimers()
  })
  it('keeps a role that’s given at the same moment', async () => {
    const {setForEveryone, setRole, now} = room({})
    const bea = {id: '@bea:x', name: 'bea', level: 0} as RoomPerson
    await Promise.all([setRole(ROOM, bea, 'moderator'), setForEveryone(ROOM, true)])
    expect(now()).toMatchObject({users: {'@ann:x': 100, '@bea:x': 50}, events: {[TYPE]: 0}})
  })
})
