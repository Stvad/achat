import {describe, expect, it, onTestFinished, vi} from 'vitest'
import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import {remembered, type ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createLastSaid} from './lastSaid'
import {toRoom} from './rooms'

const ROOM = '!r:x'
const inThread = {rel_type: 'm.thread', event_id: '$start'}
/** An event as it's stored. Its id is its text with a `$`. */
const said = (body: string, content: object = {}) => ({event_id: `$${body}`, type: 'm.room.message', sender: '@b:x', origin_server_ts: 100, content: {msgtype: 'm.text', body, ...content}})
const step = (body: string) => said(body, {msgtype: 'm.notice', 'm.relates_to': inThread})

/** `stored` is what the device has of the room, the oldest first. `older` comes only from the server. */
const world = (stored: ReturnType<typeof said>[], older: ReturnType<typeof said>[] = []) => {
  const texts = new Map<string, string>()
  const toItem = ({event_id, sender, content}: ReturnType<typeof said>, i = 0) => item(event_id.slice(1), {
    is_own: sender === '@me:x',
    timestamp: 100 + i, thread_root: 'm.relates_to' in content ? '$start' : null,
    content: !content.msgtype ? {kind: 'redacted'} : {kind: 'message', msgtype: content.msgtype.slice(2), body: texts.get(event_id) ?? content.body, html: texts.get(event_id) ?? content.body, edited: false},
  })
  /** What the server has sent of `older`. */
  const loaded: typeof stored = []
  const joinings: string[] = []
  const events = vi.fn(async ({limit, event_type: type}: {limit: number; event_type?: string}) => (type === 'm.room.member' ? joinings.map(event_id => ({event_id, type, sender: '@me:x', content: {membership: 'join'}})) : stored.toReversed().slice(0, limit)))
  const eventItems = vi.fn(async ({event_ids: ids}: {event_ids: string[]}): Promise<TimelineItemView[]> => [...loaded, ...stored].filter(({event_id}) => ids.includes(event_id)).map(event => toItem(event, stored.indexOf(event))))
  const paginate = vi.fn(async () => {
    loaded.push(...older)
    emit({type: 'timeline_diff', subscription: 1, diffs: older.splice(0).toReversed().map(event => ({op: 'push_front', value: toItem(event)}))})
    return {reached_end: true, added: true}
  })
  const unsubscribe = vi.fn(async () => null)
  const says = {type: 'm.bridge', sender: '@bot:own.bridge', content: {protocol: {id: 'facebook'}, channel: {id: '7'}}}
  const bridge = {stored: [] as object[], onServer: [says] as object[]}
  let servers: string[] | null = ['own.bridge']
  const fullState = vi.fn(async () => bridge.onServer)
  const {engine, emit} = fakeEngine({room_state: {eventsRaw: async () => bridge.stored, fullState}, timeline: {
    events, eventItems, paginate, unsubscribe,
    subscribe: async () => ({subscription: 1, items: [...loaded, ...stored].map(toItem), read_marker: null}),
  }})
  const changed = vi.fn()
  const lastSaid = createLastSaid({engine, userId: '@me:x', onDispose: () => {}} as unknown as ChatCore, changed, () => servers)
  let view: RoomListItemView
  const summary = remembered(toRoom)
  const show = () => lastSaid.addTo(view, summary(view))
  /** The engine lists the room anew, by default with the last message that's stored. */
  const list = (latest: object = {}, more: object = {}) => {
    const last = stored.at(-1) ?? said('')
    view = {
      room_id: ROOM, display_name: 'Room', state: 'joined', direct_targets: [], tags: [], counts: {}, notification: {},
      latest_event: {sender: last.sender, own: false, sender_label: 'Bea', kind: 'text', body: last.content.body, timestamp: 1000 + stored.length, sending: false, event_id: last.event_id, ...latest}, ...more,
    } as unknown as RoomListItemView
    return show()
  }
  const settled = async (latest?: object, more?: object) => {
    list(latest, more)
    for (let round = 0; round < 3; round++) {
      await new Promise(resolve => setTimeout(resolve))
      show() // as the interface does when it hears of a change
    }
    return show().preview
  }
  /** This person's own, with no words, as the engine tells of it and of a call. */
  const wordless = (event_id: string, isJoining = true) => {
    if (isJoining) joinings.push(event_id)
    return {event_id, body: '', own: true, sender: '@me:x', sender_label: null, timestamp: 5000}
  }
  return {wordless, says, bridge, fullState, name: (names: string[] | null) => { servers = names }, shownMessage: () => lastSaid.messageOf(view), stored, texts, events, eventItems, paginate, unsubscribe, changed, emit, list, show, settled}
}

it('goes by the last thing said, not by what a program says in passing in a thread', async () => {
  const {list, show, settled, changed} = world([said('hello'), said('what now?'), step('reading'), step('testing')])
  expect(await settled()).toBe('Bea: what now?')
  expect(changed, 'or nobody looks').toHaveBeenCalledTimes(1)
  expect(show()).toMatchObject({lastActivity: 100})
  expect(show(), 'the same object, or the row is drawn again each time').toBe(show())
  expect(list().preview, 'the engine lists the room anew').toBe('Bea: what now?')
})

it('leaves everything else as the engine has it, at the price of one stored message', async () => {
  for (const last of [said('hello'), said('answer', {'m.relates_to': inThread}), said('added an extension', {msgtype: 'm.notice'})]) {
    const {settled, events, eventItems, changed} = world([said('before'), last])
    expect(await settled()).toBe(`Bea: ${last.content.body}`)
    await settled()
    expect([events.mock.calls.map(([{limit}]) => limit), eventItems.mock.calls, changed.mock.calls]).toEqual([[1], [], []])
    for (const latest of [{kind: 'image', event_id: '$photo'}, {event_id: null, sending: true}, {event_id: '$call', body: ''}]) await settled(latest)
    expect(events).toHaveBeenCalledTimes(1)
  }
})

it('says so of an answer that an extension sent by itself, one’s own or somebody else’s', async () => {
  const answer = (body: string, sender: string) => ({...said(body, {msgtype: 'm.notice', 'dev.achat.by_extension': {name: 'Away'}}), sender})
  const {stored, settled, eventItems, shownMessage, list} = world([said('are you there?'), answer('back at eight', '@me:x')])
  const mine = {own: true, sender_label: null}
  expect(await settled(mine)).toBe('You (extension): back at eight')
  expect(shownMessage()).toMatchObject({eventId: '$back at eight', own: true})
  expect(list(mine).preview, 'the engine lists the room anew').toBe('You (extension): back at eight')
  stored.push(answer('me too', '@b:x'))
  expect(await settled()).toBe('Bea (extension): me too')
  expect(eventItems, 'and nobody is asked').not.toHaveBeenCalled()
  stored.push(step('reading'))
  expect(await settled(), 'also with something in passing after it').toBe('Bea (extension): me too')
  stored.push({...said('here I am'), sender: '@me:x'})
  expect(list(mine).preview, 'at once').toBe('You: here I am')
  expect(await settled(mine)).toBe('You: here I am')
  stored.push(answer('back at ten', '@me:x'), said('* are you here?', {'m.relates_to': {rel_type: 'm.replace', event_id: '$are you there?'}}))
  const latest = {...mine, event_id: '$back at ten', body: 'back at ten'}
  expect(await settled(latest), 'with an edit of something else after it').toBe('You (extension): back at ten')
  stored.push(said('typed, with the mark', {'dev.achat.by_extension': {name: 'Away'}}))
  expect(await settled(), 'the chat doesn’t say so either').toBe('Bea: typed, with the mark')
  stored.push(said('good'))
  expect([list().preview, shownMessage()], 'what’s said then shows at once').toMatchObject(['Bea: good', {eventId: '$good', own: false}])
  stored.push(said('in the thread', {msgtype: 'm.notice', 'dev.achat.by_extension': {name: 'Away'}, 'm.relates_to': inThread}))
  expect(await settled(), 'one in a thread is in passing').toBe('Bea: good')
  eventItems.mockClear()
  await settled({...mine, event_id: '$from another device'})
  expect(eventItems, 'nor about each of one’s own from another device').not.toHaveBeenCalled()
  stored.push(answer('back at nine', '@b:x'))
  expect(await settled({sender_label: null}), 'between two people nobody is named').toBe('Extension: back at nine')
})

it('stays as it is with each further step, and asks nobody for what it has shown already', async () => {
  const {stored, settled, list, changed, eventItems} = world([said('hello')])
  await settled()
  stored.push(step('reading'))
  expect(await settled()).toBe('Bea: hello')
  changed.mockClear()
  for (const body of ['testing', 'writing']) {
    stored.push(step(body))
    expect(list().preview).toBe('Bea: hello')
    expect(await settled()).toBe('Bea: hello')
  }
  expect([changed.mock.calls, eventItems.mock.calls]).toEqual([[], []])
  stored.push(said('the result', {'m.relates_to': inThread}))
  expect(await settled()).toBe('Bea: the result')
  expect(changed).toHaveBeenCalledTimes(1)
})

it('shows what somebody says at once, whatever else it still waits for', async () => {
  const {stored, settled, list, eventItems} = world([said('hello'), step('reading')])
  eventItems.mockReturnValue(new Promise(() => {}))
  await settled()
  stored.push(said('help!'))
  expect(await settled()).toBe('Bea: help!')
  const empty = world([])
  empty.list({body: '', event_id: null})
  empty.stored.push(said('hello'))
  expect(empty.list().preview, 'nor in a room that isn’t about steps at all').toBe('Bea: hello')
  list()
})

it('shows the step rather than something old when the server doesn’t say in time', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const {stored, list, show, eventItems} = world([said('hello')])
  list()
  await vi.advanceTimersByTimeAsync(0)
  stored.push(step('reading'))
  list()
  await vi.advanceTimersByTimeAsync(0)
  eventItems.mockReturnValue(new Promise(() => {}))
  stored.push(said('help!'), step('testing'))
  list()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(show().preview).toBe('Bea: testing')
})

it('keeps the time of the last edit, so that a step doesn’t move its room down either', async () => {
  const edit = {...said('hello, all', {'m.relates_to': {rel_type: 'm.replace', event_id: '$hello'}}), origin_server_ts: 900}
  const {texts, settled, show} = world([said('hello'), edit, {...edit, event_id: '$forged', sender: '@c:x', origin_server_ts: 950}, step('reading')])
  texts.set('$hello', 'hello, all')
  expect(await settled()).toBe('Bea: hello, all')
  expect(show().lastActivity).toBe(900)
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

const LISTED = {event_id: '$reading', body: 'reading'}
it('shows an edit of it, and no longer what was deleted', async () => {
  const {stored, texts, settled, changed} = world([said('hello'), said('what now?'), step('reading')])
  await settled()
  texts.set('$what now?', 'what next?')
  stored.push(said('what next?', {'m.relates_to': {rel_type: 'm.replace', event_id: '$what now?'}}))
  expect(await settled(LISTED), 'the engine still lists the step').toBe('Bea: what next?')
  changed.mockClear()
  stored[1].content = {} as never
  expect(await settled(LISTED)).toBe('Bea: hello')
  expect(changed).toHaveBeenCalledTimes(1)
})

it('says of an album what the engine would, and nothing that its writer has hidden', async () => {
  for (const [content, preview] of [
    [{kind: 'gallery', body: 'the lake', html: 'the lake', items: []}, 'Bea: the lake'],
    [{kind: 'message', msgtype: 'text', body: 'she says yes', html: 'she says <span data-mx-spoiler>yes</span>', edited: false}, 'Bea: she says …'],
    [{kind: 'image', filename: 'a.jpg', caption: 'it’s a cat', html: 'it’s a <span data-mx-spoiler>cat</span>'}, 'Bea: Photo: it’s a …'],
    [{kind: 'image', filename: 'a.jpg', caption: null, html: null}, 'Bea: Photo'],
    [{kind: 'file', filename: 'plan.pdf', caption: null, html: null}, 'Bea: File'],
    [{kind: 'audio', filename: 'a.ogg', caption: null, html: null, voice: true}, 'Bea: Voice message'],
  ] as const) {
    const {settled, eventItems} = world([said('hello'), said('last'), step('reading')])
    eventItems.mockResolvedValue([item('last', {content})])
    expect(await settled()).toBe(preview)
  }
})

it('knows which message it shows, and whose', async () => {
  const {stored, settled, shownMessage} = world([said('hello'), step('reading')])
  await settled()
  expect(shownMessage()).toMatchObject({eventId: '$hello', own: false})
  stored.push({...said('mine'), sender: '@me:x'})
  await settled({own: true})
  expect(shownMessage()).toMatchObject({eventId: '$mine', own: true})
  stored.push(step('testing'))
  await settled()
  expect(shownMessage()).toMatchObject({eventId: '$mine', own: true})
  stored.push({...said('mine, edited', {'m.relates_to': {rel_type: 'm.replace', event_id: '$mine'}}), sender: '@me:x'})
  await settled({own: true})
  stored.push(step('writing'))
  await settled()
  expect(shownMessage(), 'not the edit').toMatchObject({eventId: '$mine', own: true})
  await settled({event_id: null, sending: true, own: true})
  expect(shownMessage()).toBeNull()
})

it('asks the server for older messages when the device has only steps, once for all that follow', async () => {
  const {stored, settled, paginate, unsubscribe} = world([step('reading'), step('testing')], [said('hello'), said('what now?'), step('starting')])
  expect(await settled()).toBe('Bea: what now?')
  stored.push(step('writing'))
  expect(await settled()).toBe('Bea: what now?')
  expect(paginate).toHaveBeenCalledTimes(1)
  expect(unsubscribe, 'the room doesn’t stay open').toHaveBeenCalledTimes(1)
})

it('looks for what somebody said while the device missed some', async () => {
  const older: ReturnType<typeof said>[] = []
  const {stored, settled} = world([said('hello'), step('reading')], older)
  await settled()
  older.push(...stored.splice(0), said('come now'))
  stored.push(step('testing'))
  expect(await settled()).toBe('Bea: come now')
})

it('waits for messages that come after the engine has said that there are no more', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const {list, show, paginate} = world([step('reading')], [said('hello')])
  const now = paginate.getMockImplementation()!
  paginate.mockImplementation(async () => {
    setTimeout(now, 500)
    return {reached_end: true, added: false}
  })
  list()
  await vi.advanceTimersByTimeAsync(1000)
  expect(show().preview).toBe('Bea: hello')
})

it('tries again by itself after a failure, less and less often, and then only with the next connection', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {list, show, paginate, emit, changed} = world([step('reading')], [said('hello')])
  changed.mockImplementation(() => void show()) // as the interface does
  const now = paginate.getMockImplementation()!
  paginate.mockRejectedValue(new Error('offline'))
  list()
  await vi.advanceTimersByTimeAsync(0)
  const tries = [paginate.mock.calls.length]
  for (const seconds of [5, 20, 60, 3600]) {
    await vi.advanceTimersByTimeAsync(seconds * 1000)
    tries.push(paginate.mock.calls.length)
  }
  expect(tries).toEqual([1, 2, 3, 4, 4])
  expect(show().preview).toBe('Bea: reading')
  emit({type: 'sync_status', state: 'live'})
  await vi.advanceTimersByTimeAsync(0)
  expect(paginate).toHaveBeenCalledTimes(5)
  paginate.mockImplementation(now)
  await vi.advanceTimersByTimeAsync(5000)
  expect(show().preview, 'and from the beginning').toBe('Bea: hello')
})

it('gives up on an answer that never comes, tries again once for all steps, and not after it was found', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const {stored, list, show, paginate, unsubscribe, events, changed} = world([step('reading')], [said('hello')])
  changed.mockImplementation(() => void show())
  paginate.mockReturnValueOnce(new Promise(() => {}))
  list()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(unsubscribe).toHaveBeenCalledTimes(1)
  for (const body of ['testing', 'writing']) {
    stored.push(step(body))
    list()
    await vi.advanceTimersByTimeAsync(1000)
  }
  expect([show().preview, paginate.mock.calls.length]).toEqual(['Bea: writing', 1])
  await vi.advanceTimersByTimeAsync(3000)
  expect([show().preview, paginate.mock.calls.length]).toEqual(['Bea: hello', 2])
  const asked = events.mock.calls.length
  await vi.advanceTimersByTimeAsync(3600_000)
  expect(events).toHaveBeenCalledTimes(asked)
})

it('starts over with a new connection, whatever it still meant to do', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {list, show, paginate, events, emit, changed} = world([step('reading')], [said('hello')])
  changed.mockImplementation(() => void show())
  paginate.mockRejectedValueOnce(new Error('offline'))
  list()
  await vi.advanceTimersByTimeAsync(1000)
  emit({type: 'sync_status', state: 'live'})
  await vi.advanceTimersByTimeAsync(0)
  expect(show().preview).toBe('Bea: hello')
  const asked = events.mock.calls.length
  await vi.advanceTimersByTimeAsync(3600_000)
  expect(events).toHaveBeenCalledTimes(asked)
})

it('doesn’t go through a whole long room for it', async () => {
  const {settled, paginate} = world([step('reading')])
  paginate.mockResolvedValue({reached_end: false, added: false})
  expect(await settled()).toBe('Bea: reading')
  expect(paginate).toHaveBeenCalledTimes(5)
})

it('shows the step when nothing else can be found, and tries again once there’s a connection', async () => {
  const {settled, show, paginate, emit, changed} = world([step('reading')], [said('hello')])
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
  await vi.waitFor(() => expect(show().preview).toBe('Bea: hello'))
})

describe('after joining a chat that one’s own bridge has filled before', () => {
  it('goes by the last thing said, also if only the server has it', async () => {
    for (const {settled, wordless, show} of [world([said('hello')]), world([], [said('hello')])]) {
      const joined = wordless('$joined')
      expect(await settled(joined)).toBe('Bea: hello')
      expect(show().lastActivity).toBe(100)
      expect(await settled({...joined, event_id: '$said', body: 'new', own: false, sender_label: 'Bea', timestamp: 6000}), 'what comes later').toBe('Bea: new')
    }
  })
  it('names nobody in a chat of two', async () => {
    const {settled, wordless} = world([said('hello')])
    expect(await settled(wordless('$joined'), {is_direct: true, direct_targets: ['@b:x']})).toBe('hello')
  })
  it('leaves a room as it is in which nobody has said anything, and asks only once', async () => {
    const {settled, wordless, show, paginate} = world([])
    const joined = wordless('$joined')
    expect(await settled(joined)).toBe('')
    await settled(joined)
    expect(show().lastActivity).toBe(5000)
    expect(paginate).toHaveBeenCalledTimes(1)
  })
  it('looks again later if there’s something that can’t be read yet', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const {list, wordless, paginate, emit} = world([], [said('hello', {msgtype: ''})])
    const joined = wordless('$joined')
    paginate.mockImplementationOnce(async () => {
      emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_front', value: item('locked', {content: {kind: 'unable_to_decrypt', reason: 'unknown', session_id: null}})}]})
      return {reached_end: true, added: true}
    })
    list(joined)
    await vi.advanceTimersByTimeAsync(3000)
    expect(paginate).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    list(joined)
    await vi.advanceTimersByTimeAsync(3000)
    expect(paginate).toHaveBeenCalledTimes(2)
  })
  it.each<[string, (given: ReturnType<typeof world>) => void]>([
    ['isn’t from a bridge', ({bridge}) => { bridge.onServer = [] }],
    ['is from somebody else’s', ({bridge, says}) => { bridge.onServer = [{...says, sender: '@bot:else.where'}] }],
    ['is from one, but this person has named none', ({name}) => name([])],
  ])('counts the joining of a room that %s', async (_, change) => {
    const given = world([said('hello')])
    change(given)
    expect(await given.settled(given.wordless('$joined'))).toBe('')
    expect(given.show().lastActivity).toBe(5000)
  })
  it('asks the server where a room is from only if the engine doesn’t know', async () => {
    const {settled, wordless, bridge, says, fullState} = world([said('hello')])
    bridge.stored = [says]
    expect(await settled(wordless('$joined'))).toBe('Bea: hello')
    expect(fullState).not.toHaveBeenCalled()
  })
  it('waits until it’s known which bridges are one’s own', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const {list, show, wordless, name} = world([said('hello')])
    name(null)
    const joined = wordless('$joined')
    list(joined)
    await vi.advanceTimersByTimeAsync(1000)
    expect(show().preview).toBe('')
    name(['own.bridge'])
    await vi.advanceTimersByTimeAsync(5000)
    show()
    await vi.advanceTimersByTimeAsync(1000)
    expect(show().preview).toBe('Bea: hello')
  })
  it('doesn’t take a call for that, which is news', async () => {
    const {settled, wordless, show, paginate} = world([said('hello')])
    expect(await settled(wordless('$call', false))).toBe('')
    expect(show().lastActivity).toBe(5000)
    expect(paginate).not.toHaveBeenCalled()
  })
})
