import {createHash} from 'node:crypto'
import {afterEach, describe, expect, it, vi, type Mock} from 'vitest'
import type {RoomPerson} from './api'
import {keepFiles} from './codeFiles.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createRoomExtensions} from './roomExtensions'
import {createRoomSettings} from './roomSettings'

const ROOM = '!a:x'
const TYPE = 'dev.achat.room.extension'
const pointer = (id: string, event: unknown = '$1', sender = '@ann:x') => ({type: TYPE, state_key: id, sender, content: {event}})
const member = (user_id: string, power_level: number) => ({user_id, display_name: user_id.slice(1, 4), power_level, membership: 'join', avatar_url: null})
const code = {id: 'a', eventId: '$1', addedBy: '@ann:x'}

const start = ({level = 50, needed = {}, encrypted = false, event = {}, verified = null, server = keepFiles()}: {
  level?: number; needed?: Record<string, number>; encrypted?: boolean | null; event?: object; verified?: unknown; server?: ReturnType<typeof keepFiles>
} = {}) => {
  const [eventsRaw, fullState] = [vi.fn(async (): Promise<unknown[]> => []), vi.fn(async (): Promise<unknown[]> => [])]
  const sendEvent = vi.fn<(params: object) => Promise<void>>(async () => {})
  const sendRawEvent = vi.fn<(params: object) => Promise<string>>(async () => '$sent')
  const source = {sender: '@ann:x', content: {body: 'Added', 'dev.achat.extension': {source: 'export default 1'}}, ...event}
  const {engine, emit} = fakeEngine({
    room_state: {eventsRaw, fullState, sendEvent}, messages: {sendRawEvent},
    timeline: {eventSource: async () => ({source: JSON.stringify(source), encrypted: verified !== null, encryption: JSON.stringify({verification_state_now: verified})})},
    members: {
      permissions: async () => ({own_power_level: level}), powerLevels: async () => ({state_default: 50, events: needed}),
      list: async () => [member('@ann:x', 100), member('@bob:x', 50), member('@cat:x', 0)],
    },
  })
  const changed = vi.fn(async () => {})
  const endings: (() => void)[] = []
  let gap: (roomId: string) => void = () => {}
  const core = {engine: {...server, ...engine}, changed, userId: '@ann:x', rooms: () => [{room_id: ROOM, encrypted}], onDispose: (act: () => void) => endings.push(act), onGap: (act: typeof gap) => { gap = act }}
  const extensions = createRoomExtensions(core as unknown as ChatCore)
  const listTells = (room = ROOM) => emit({type: 'room_list_diff', diffs: [{op: 'set', index: 0, value: {room_id: room}}]})
  return {
    extensions, server, changed, emit, eventsRaw, fullState, sendEvent, sendRawEvent, listTells,
    gap: (roomId = ROOM) => gap(roomId), dispose: () => endings.forEach(act => act()),
    conversationTells: (content: object = {kind: 'state_event', event_type: TYPE}) => emit({type: 'timeline_diff', diffs: [{op: 'push_back', value: {content}}]}),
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
  await settle()
  const list = extensions.list(ROOM)
  expect(list).toEqual([code, {...code, id: 'b', eventId: '$2'}])
  listTells('!other:x')
  conversationTells({kind: 'state_event', event_type: 'm.room.topic'})
  conversationTells({kind: 'message'})
  expect(eventsRaw).toHaveBeenCalledOnce()
  listTells()
  await settle()
  expect(extensions.list(ROOM), 'the same until something changes').toBe(list)
  expect(changed).toHaveBeenCalledOnce()
  eventsRaw.mockResolvedValue([{...pointer('a'), content: {}}, pointer('b', '$2')])
  conversationTells()
  await settle()
  expect(events(), 'one was removed').toEqual(['$2'])
  expect(fullState, 'which can be megabytes').not.toHaveBeenCalled()
})

it('asks the server what a room has that isn’t open', async () => {
  const {extensions, fullState, eventsRaw} = start()
  fullState.mockResolvedValue([pointer('a')])
  expect(await extensions.current(ROOM)).toEqual([code])
  expect(eventsRaw, 'which can be old').not.toHaveBeenCalled()
})

it.each([[null], [7], [{}], [{...pointer('a'), content: null}], [pointer('a', 5)], [pointer('a', '')], [pointer('')], [pointer('a b')], [pointer('"'.repeat(20))], [pointer('a'.repeat(65))], [{...pointer('a'), sender: undefined}]])(
  'takes %j from someone else for nothing', async raw => {
    const {extensions, eventsRaw, events} = start()
    eventsRaw.mockResolvedValue([raw])
    extensions.open(ROOM)
    await settle()
    expect(events()).toEqual([])
  })

it('keeps the newest answer when an older one is slower', async () => {
  const {extensions, eventsRaw, events, listTells} = start()
  const answers = later(eventsRaw)
  extensions.open(ROOM)
  listTells()
  answers[1]([pointer('a', '$new')])
  answers[0]([pointer('a', '$old')])
  await settle()
  expect(events()).toEqual(['$new'])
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
    conversationTells()
    await settle()
    expect(events(), 'also when the room goes back to an earlier version').toEqual(['$old'])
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
  await expect(extensions.load(ROOM, code)).rejects.toThrow('can’t be read')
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
  const others = [{body: 'Look at this'}, {'m.mentions': {user_ids: ['@ann:x']}}, {msgtype: 'm.text'}, {forwarded: {by: '@bob:x'}}, {format: 'org.matrix.custom.html', formatted_body: 'x'}, {body: (first.body as string).replace('Links', 'Other')}]
  for (const other of others) expect(await isAsWritten({...first, ...other}), JSON.stringify(other)).toBe(false)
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
  await expect(extensions.put(ROOM, {name: 'Links', source: 'x'}, 'a', seen)).rejects.toThrow('Somebody changed the extensions of this conversation at the same moment')
  expect(sendEvent).not.toHaveBeenCalled()
  sendEvent.mockImplementationOnce(async () => {})
  await expect(extensions.put(ROOM, {name: 'Links', source: 'x'}, 'a'), 'theirs came right after ours').rejects.toThrow('Somebody changed the extensions of this conversation at the same moment')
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
    await expect(room.extensions.load(ROOM, code)).rejects.toThrow('isn’t on the server any more')
  })

  it('has none if the file is other code than the message says, or the message makes no sense', async () => {
    const {content, server} = await put()
    const extension = content['dev.achat.extension'] as {file: object}
    const other = await put({server})
    server.files.set((extension.file as {url: string}).url, server.files.get(((other.content['dev.achat.extension'] as typeof extension).file as {url: string}).url)!.map(byte => byte ^ 1))
    await expect(reading(content, server).load(ROOM, code)).rejects.toThrow('isn’t what its message says')
    await expect(reading({'dev.achat.extension': {...extension, name: 'Other'}}, (await put()).server).load(ROOM, code)).rejects.toThrow('isn’t what its message says')
    for (const file of [7, {...extension.file, hash: 'x'}, {...extension.file, url: 'https://elsewhere.example/x'}]) await expect(reading({'dev.achat.extension': {...extension, file}}, server).load(ROOM, code)).rejects.toThrow('can’t be read')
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
    await expect(extensions.put(ROOM, {name: 'Links', source: 'x'.repeat(50_000_001)})).rejects.toThrow('50.1 MB, and 50 MB is the most')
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
    const core = {engine, userId: '@ann:x', rooms: () => [{room_id: ROOM, encrypted, is_tombstoned: closed}], onDispose: () => {}, onGap: () => {}} as unknown as ChatCore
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
