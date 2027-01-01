import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Message} from './api'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'

const [OLD, NEW] = ['!old:x.org', '!new']
interface Fake {
  state?: 'joined' | 'invited' | 'left'
  /** What its `m.room.tombstone` says. */
  closed?: unknown
  /** Which room it says it replaces. */
  after?: unknown
  kind?: string
  /** When this person said the last thing there. */
  said?: number
}
const view = (id: string, {state = 'joined', closed, kind = 'text', said}: Fake) => ({
  room_id: id, display_name: id, display_avatar_url: null, state, room_kind: kind, is_direct: false, direct_targets: [], tags: [], encrypted: true, is_tombstoned: closed !== undefined,
  counts: {unread: 0, notifying: 0, highlight: 0, marked: false}, notification: {room: null, default: 'all'}, unread: 0,
  latest_event: said === undefined ? null : {own: true, sending: false, kind: 'text', body: 'see you at eight', timestamp: said, event_id: '$late', sender: '@me:x', sender_label: null, emotes: []},
})

const start = async (first: Record<string, Fake>, more: Record<string, unknown> = {}) => {
  let rooms = first
  const [send, react, sendRawEvent] = [vi.fn(async () => null), vi.fn(async () => null), vi.fn(async () => '$sent')]
  const {engine, emit} = fakeEngine({
    account: {data: async () => null, setReadReceipts: async () => null},
    timeline: {subscribeRoomList: async () => ({subscription: 0}), subscribe: async () => ({subscription: 1, items: [item('1'), item('2', {is_own: true, sender: '@me:x'})]}), unsubscribe: async () => null, events: async () => [],
      eventSource: async () => ({source: JSON.stringify({content: {msgtype: 'm.text', body: 'hi?'}}), encrypted: true, encryption: null, original: null})},
    room_state: {
      accountData: async () => null,
      eventsRaw: async ({room_id}: {room_id: string}) => (rooms[room_id].closed === undefined ? [] : [{type: 'm.room.tombstone', state_key: '', sender: '@bea:away.org', content: rooms[room_id].closed}]),
      event: async ({room_id}: {room_id: string}) => {
        if (rooms[room_id]?.state === 'left') throw new Error('unknown_room')
        return rooms[room_id].after === undefined ? {} : {predecessor: rooms[room_id].after}
      },
    },
    rooms: {upgradeServers: async () => ['x.org', 'x.org', 'elsewhere.org']},
    members: {member: async ({user_id}: {user_id: string}) => ({user_id, display_name: 'Bea'})},
    messages: {send, react, sendRawEvent}, ...more,
  } as never)
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  const now = (next: Record<string, Fake>) => {
    rooms = next
    emit({type: 'room_list_diff', subscription: 0, diffs: [{op: 'reset', values: Object.entries(rooms).filter(([, {state}]) => state !== 'left').map(([id, room]) => view(id, room))}]})
  }
  await vi.waitFor(() => { now(first); expect(chat.rooms().length).toBeGreaterThan(0) })
  return {chat, now, send, react, sendRawEvent}
}
const goesOnIn = (id: unknown) => ({body: 'This room has been replaced', replacement_room: id})
const after = (id: string) => ({room_id: id, event_id: '$last'})
/** Everything that was asked has been answered by then. */
const settle = () => vi.advanceTimersByTimeAsync(250)
beforeEach(() => void vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']}))
afterEach(() => void vi.useRealTimers())

it('says where a closed room goes on, and who said so', async () => {
  const {chat} = await start({[OLD]: {closed: goesOnIn(NEW)}, '!other:x.org': {}})
  await vi.waitFor(() => expect(chat.replaced.by(OLD)?.next).toEqual({address: NEW, via: ['away.org', 'x.org', 'elsewhere.org']}))
  expect(chat.replaced.by(OLD)).toMatchObject({by: {id: '@bea:away.org', name: 'Bea'}, joined: false, confirmed: false})
  expect([chat.room(OLD)?.replaced, chat.room('!other:x.org')?.replaced]).toEqual([true, false])
  expect(chat.replaced.by('!other:x.org')).toBeNull()
  chat.dispose()
})

it.each([
  ['no room at all', {}], ['nothing', null], ['a number', goesOnIn(5)], ['an address, which could lead elsewhere tomorrow', goesOnIn('#new:x.org')], ['a person', goesOnIn('@bea:x.org')],
  ['two words', goesOnIn('!new and more')], ['a link', goesOnIn('https://matrix.to/#/!new')], ['itself', goesOnIn(OLD)], ['one with a character that turns text round', goesOnIn('!abc\u202Etxt')], ['one with a character nobody sees', goesOnIn('!new\u200B')], ['something endless', goesOnIn(`!${'a'.repeat(300)}`)],
])('goes nowhere when the closed room names %s', async (_, closed) => {
  const {chat} = await start({[OLD]: {closed}})
  await vi.waitFor(() => expect(chat.replaced.by(OLD)).toMatchObject({next: null, by: {id: '@bea:away.org'}}))
  chat.dispose()
})

it('leaves the old room behind only once you’re in the new one, and that says so too', async () => {
  const {chat, now} = await start({[OLD]: {closed: goesOnIn(NEW)}})
  const isLeftBehind = () => chat.rooms().find(({id}) => id === OLD)?.leftBehind
  await vi.waitFor(() => expect(chat.replaced.by(OLD)?.next).toBeTruthy())
  expect(isLeftBehind(), 'not in the new one').toBe(false)
  now({[OLD]: {closed: goesOnIn(NEW)}, [NEW]: {state: 'invited', after: after(OLD)}})
  await settle()
  expect([isLeftBehind(), chat.replaced.by(OLD)?.joined], 'only invited').toEqual([false, false])
  now({[OLD]: {closed: goesOnIn(NEW)}, [NEW]: {after: after(OLD)}})
  await vi.waitFor(() => expect(isLeftBehind()).toBe(true))
  expect(chat.replaced.by(OLD)).toMatchObject({joined: true, confirmed: true})
  expect(chat.replaced.before(NEW)).toBe(OLD)
  now({[OLD]: {closed: goesOnIn(NEW)}, [NEW]: {state: 'left'}})
  await vi.waitFor(() => expect(isLeftBehind(), 'left the new one again').toBe(false))
  chat.dispose()
})

it.each([['no other', undefined], ['another one', after('!another:x.org')], ['nonsense', 'nonsense']])('takes no room’s word for it when the new one says it replaces %s', async (_, says) => {
  const {chat} = await start({[OLD]: {closed: goesOnIn(NEW)}, [NEW]: {after: says}})
  await vi.waitFor(() => expect(chat.replaced.by(OLD)?.joined).toBe(true))
  await settle()
  expect(chat.replaced.by(OLD)?.confirmed).toBe(false)
  expect([chat.room(OLD)?.leftBehind, chat.replaced.before(NEW)]).toEqual([false, null])
  chat.dispose()
})

it('takes no notice of a room that says it replaces one which goes on', async () => {
  const {chat} = await start({[OLD]: {}, [NEW]: {after: after(OLD)}})
  await settle()
  expect([chat.room(OLD)?.leftBehind, chat.replaced.before(NEW)]).toEqual([false, null])
  chat.dispose()
})

it('never leaves behind all of several rooms, whatever they say of each other', async () => {
  const [a, b, c] = ['!a:x.org', '!b:x.org', '!c:x.org']
  const {chat, now} = await start({[a]: {closed: goesOnIn(b), after: after(b)}, [b]: {closed: goesOnIn(a), after: after(a)}})
  await vi.waitFor(() => expect(chat.replaced.by(a)?.confirmed && chat.replaced.by(b)?.confirmed).toBe(true))
  expect(chat.rooms().map(({leftBehind}) => leftBehind)).toEqual([false, false])
  now({[a]: {closed: goesOnIn(b)}, [b]: {closed: goesOnIn(c), after: after(a)}, [c]: {after: after(b)}})
  await vi.waitFor(() => expect(chat.rooms().map(({leftBehind}) => leftBehind), 'replaced twice').toEqual([true, true, false]))
  now({[a]: {closed: goesOnIn(b)}, [b]: {closed: goesOnIn(c), after: after(a)}})
  await vi.waitFor(() => expect(chat.rooms().map(({leftBehind}) => leftBehind), 'the newest isn’t there').toEqual([false, false]))
  chat.dispose()
})

it('follows when whoever closed it says something else', async () => {
  const {chat, now} = await start({[OLD]: {closed: goesOnIn(NEW)}})
  await vi.waitFor(() => expect(chat.replaced.by(OLD)?.next?.address).toBe(NEW))
  now({[OLD]: {closed: goesOnIn('!newer')}})
  await vi.waitFor(() => expect(chat.replaced.by(OLD)?.next?.address).toBe('!newer'))
  chat.dispose()
})

it('doesn’t lead to a space, where nobody could write', async () => {
  const {chat} = await start({[OLD]: {closed: goesOnIn(NEW)}, [NEW]: {after: after(OLD), kind: 'space'}})
  await vi.waitFor(() => expect(chat.replaced.by(OLD)?.next).toBeTruthy())
  await settle()
  expect([chat.replaced.by(OLD)?.joined, chat.room(OLD)?.leftBehind]).toEqual([false, false])
  chat.dispose()
})

it('sends nothing into a closed room, also as an admin, whom the server would let', async () => {
  const {chat, send, react, sendRawEvent} = await start({[OLD]: {closed: goesOnIn(NEW)}, '!other:x.org': {}})
  await expect(chat.sendText(OLD, {body: 'hi'})).rejects.toThrow('This chat is closed')
  await expect(chat.reactions.toggle({roomId: OLD, eventId: '$1'} as Message, '👍')).rejects.toThrow('This chat is closed')
  const answered = {roomId: OLD, eventId: '$1', senderId: '@bea:x.org', text: 'hi?', mention: false, trustIssue: null}
  await expect(chat.answers.send(answered, 'later', 'Away', () => {}), 'nor by an extension').rejects.toThrow('This chat is closed')
  expect([send, react, sendRawEvent].flatMap(({mock}) => mock.calls)).toEqual([])
  await chat.sendText('!other:x.org', {body: 'hi'})
  expect(send).toHaveBeenCalledTimes(1)
  chat.dispose()
})

it('offers nothing in a closed room that would only be refused', async () => {
  const offeredIn = async (closed?: unknown) => {
    const {chat} = await start({[OLD]: {closed}})
    await vi.waitFor(() => { chat.messages(OLD); expect(chat.messages(OLD)).toHaveLength(2) })
    const [theirs, mine] = chat.messages(OLD)
    const file = {...mine, attachment: {}} as typeof mine
    const offered = [chat.replies.canReply(theirs), chat.reactions.canReact(theirs), chat.changes.canEdit(mine), chat.changes.canCaption(file)]
    chat.dispose()
    return offered
  }
  expect(await offeredIn()).toEqual([true, true, true, true])
  expect(await offeredIn(goesOnIn(NEW))).toEqual([false, false, false, false])
})

it('tries again when it couldn’t be read, and doesn’t call that a no', async () => {
  const [closings, starts] = [vi.fn(async () => [{sender: '@bea:away.org', content: goesOnIn(NEW)}]), vi.fn(async () => ({predecessor: after(OLD)}))]
  closings.mockRejectedValueOnce(new Error('busy'))
  starts.mockRejectedValueOnce(new Error('busy'))
  const {chat} = await start({[OLD]: {closed: goesOnIn(NEW)}, [NEW]: {}}, {room_state: {accountData: async () => null, eventsRaw: closings, event: starts}})
  await vi.waitFor(() => expect(chat.replaced.by(OLD)).toMatchObject({joined: true, confirmed: null}), 3000)
  await vi.waitFor(() => expect(chat.replaced.by(OLD)?.confirmed).toBe(true), 3000)
  chat.dispose()
})

// The engine keeps a copy of a room's state for half a minute. It can say that a room is closed a moment before it drops the one from before that, or keep that one to its end.
it.each([['a moment later', 1, 2500], ['only once its copy of the room is too old', 3, 35_000]])('asks again when the engine says that a room is closed and has the closing %s', async (_, without, withinMs) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const closings = vi.fn(async () => (closings.mock.calls.length > without ? [{sender: '@bea:x', content: goesOnIn(NEW), origin_server_ts: Date.now() - 1000}] : []))
  const late = {event_id: '$late', origin_server_ts: Date.now(), sender: '@me:x', type: 'm.room.message', content: {msgtype: 'm.text', body: 'see you at eight'}}
  const timeline = {subscribeRoomList: async () => ({subscription: 0}), subscribe: async () => ({subscription: 1, items: []}), unsubscribe: async () => null, events: async () => [late]}
  const {chat} = await start({[OLD]: {closed: goesOnIn(NEW), said: Date.now()}}, {room_state: {accountData: async () => null, eventsRaw: closings}, timeline})
  await settle()
  expect([closings.mock.calls.length, chat.replaced.by(OLD)]).toEqual([1, null])
  await vi.advanceTimersByTimeAsync(withinMs)
  expect([chat.replaced.by(OLD)?.next?.address, chat.room(OLD)?.sentTooLate]).toEqual([NEW, true])
  chat.dispose()
  vi.restoreAllMocks()
})

it('asks no more once achat is closed', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const closings = vi.fn(async () => [])
  const {chat} = await start({[OLD]: {closed: goesOnIn(NEW)}}, {room_state: {accountData: async () => null, eventsRaw: closings}})
  await settle()
  chat.dispose()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(closings).toHaveBeenCalledTimes(1)
  vi.restoreAllMocks()
})

it('keeps the name of who closed it when that can’t be looked up any more', async () => {
  const member = vi.fn(async ({user_id}: {user_id: string}) => ({user_id, display_name: 'Bea'}) as object | null)
  const {chat, now} = await start({[OLD]: {closed: goesOnIn(NEW)}}, {members: {member}})
  await vi.waitFor(() => expect(chat.replaced.by(OLD)?.by.name).toBe('Bea'))
  member.mockResolvedValue(null)
  now({[OLD]: {closed: goesOnIn('!newer')}})
  await vi.waitFor(() => expect(chat.replaced.by(OLD)).toMatchObject({next: {address: '!newer'}, by: {name: 'Bea'}}))
  chat.dispose()
})

it('counts a new room as unconfirmed when it can’t be read at all', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const room_state = {accountData: async () => null, eventsRaw: async () => [{sender: '@bea:away.org', content: goesOnIn(NEW)}], event: async () => { throw new Error('broken') }}
  const {chat} = await start({[OLD]: {closed: goesOnIn(NEW)}, [NEW]: {}}, {room_state})
  await vi.waitFor(() => expect(chat.replaced.by(OLD)).toMatchObject({joined: true, confirmed: false}), 4000)
  chat.dispose()
  vi.restoreAllMocks()
})

it('tells of what’s held back because of a changed identity only in a closed room, where nothing asks about that', async () => {
  const waits = (id: string, blocked: object | null) => item(id, {is_own: true, sender: '@me:x', event_id: null, transaction_id: id, send_state: {status: 'failed', recoverable: true, error: '', blocked}})
  const items = [waits('held back', {kind: 'identity_changed', user_ids: ['@bea:x']}), waits('no connection', null)]
  const timeline = {subscribeRoomList: async () => ({subscription: 0}), subscribe: async () => ({subscription: 1, items}), unsubscribe: async () => null, events: async () => []}
  const {chat, now} = await start({[OLD]: {}}, {timeline})
  chat.messages(OLD)
  await settle()
  expect(chat.outbox.failed(OLD)).toEqual([])
  now({[OLD]: {closed: goesOnIn(NEW)}})
  await vi.waitFor(() => expect(chat.outbox.failed(OLD)).toMatchObject([{id: 'held back', notSentBecause: 'Someone here has a new identity since you verified them'}]))
  chat.dispose()
})

describe('what this person wrote that got there only once the room was closed', () => {
  const HOUR = 3_600_000
  const closedAt = Date.now() - 2 * HOUR
  const mine = (id: string, timestamp: number, over: object = {}) => item(id, {is_own: true, sender: '@me:x', timestamp, ...over})
  /** The same, as the server sent it. */
  const stored = ({event_id, sender, timestamp}: ReturnType<typeof item>): object => ({event_id, sender, origin_server_ts: timestamp, content: {msgtype: 'm.text'}})
  const open = async (items: ReturnType<typeof item>[], {said = closedAt + 1, dealtWith = null as unknown, closed = closedAt, events = items.filter(({send_state}) => !send_state).map(stored), closer = '@bea:x'} = {}) => {
    const setAccountData = vi.fn(async () => null)
    const [read, accountData] = [vi.fn<(params: {event_type: string; limit: number}) => Promise<object[]>>(async () => events.toReversed()), vi.fn(async () => dealtWith)]
    const {chat} = await start({[OLD]: {closed: goesOnIn(NEW), said}}, {
      timeline: {subscribeRoomList: async () => ({subscription: 0}), subscribe: async () => ({subscription: 1, items}), unsubscribe: async () => null, events: read},
      room_state: {
        eventsRaw: async () => [{type: 'm.room.tombstone', state_key: '', sender: closer, origin_server_ts: closed, content: goesOnIn(NEW)}],
        event: async () => ({}), accountData, setAccountData,
      },
    })
    chat.messages(OLD)
    await settle()
    return {chat, setAccountData, read, accountData, late: () => chat.replaced.tooLate(OLD).map(({id}) => id), isTold: () => chat.room(OLD)?.sentTooLate}
  }

  it('is told of, but not what came before, what others wrote, or what hasn’t been sent', async () => {
    const {chat, late, isTold} = await open([
      mine('before', closedAt - 1), item('theirs', {timestamp: closedAt + 1}), mine('late', closedAt + 2), mine('later', closedAt + 3),
      mine('waits', closedAt + 4, {event_id: null, send_state: {status: 'sending'}}), mine('on its way back', closedAt + 5, {send_state: {status: 'sent'}}),
    ])
    expect([late(), isTold()]).toEqual([['late', 'later'], true])
    chat.dispose()
  })

  it('isn’t told of again once it was answered, here or on another device', async () => {
    const {chat, late, isTold, setAccountData} = await open([mine('late', closedAt + 1), mine('later', closedAt + 2)], {said: closedAt + 2})
    const [first, second] = chat.replaced.tooLate(OLD)
    chat.replaced.settle(first)
    expect([late(), isTold()]).toEqual([['later'], true])
    chat.replaced.settle(second)
    expect([late(), isTold()]).toEqual([[], false])
    await settle()
    const [{content, event_type}] = setAccountData.mock.lastCall as unknown as [{content: unknown; event_type: string}]
    expect(event_type).toMatch(/^dev\.achat\./)
    chat.dispose()
    const other = await open([mine('late', closedAt + 1), mine('later', closedAt + 2)], {said: closedAt + 2, dealtWith: content})
    expect([other.late(), other.isTold()]).toEqual([[], false])
    other.chat.dispose()
  })

  it('saves one answer after the other, so that an older one doesn’t come last', async () => {
    const {chat, setAccountData} = await open([mine('late', closedAt + 1), mine('later', closedAt + 2)])
    let isSaved = () => {}
    setAccountData.mockImplementationOnce(() => new Promise(resolve => { isSaved = () => resolve(null) }))
    chat.replaced.tooLate(OLD).forEach(message => chat.replaced.settle(message))
    await settle()
    expect(setAccountData).toHaveBeenCalledTimes(1)
    isSaved()
    await vi.waitFor(() => expect(setAccountData).toHaveBeenCalledTimes(2))
    expect(setAccountData).toHaveBeenLastCalledWith(expect.objectContaining({content: {settled_to: closedAt + 2}}))
    chat.dispose()
  })

  it('saves the next answer even if one hangs', async () => {
    const {chat, setAccountData} = await open([mine('late', closedAt + 1), mine('later', closedAt + 2)])
    setAccountData.mockImplementationOnce(() => new Promise(() => {}))
    vi.useFakeTimers()
    try {
      chat.replaced.tooLate(OLD).forEach(message => chat.replaced.settle(message))
      await vi.advanceTimersByTimeAsync(60_000)
    } finally {
      vi.useRealTimers()
    }
    expect(setAccountData).toHaveBeenCalledTimes(2)
    chat.dispose()
  })

  it('is told of in a thread as well', async () => {
    const {chat, late} = await open([item('root', {timestamp: closedAt - 1}), mine('reply', closedAt + 1, {thread_root: '$root'})])
    expect(chat.messages(OLD).map(({id}) => id), 'which only the thread shows').toEqual(['root'])
    expect(late()).toEqual(['reply'])
    chat.dispose()
  })

  it('isn’t when somebody only joined, changed what they wrote before, or somebody else wrote', async () => {
    const early = mine('early', closedAt - 1)
    const change = {...stored(early), event_id: '$change', origin_server_ts: closedAt + 1, content: {msgtype: 'm.text', 'm.relates_to': {rel_type: 'm.replace', event_id: '$early'}}}
    const joined = {event_id: '$joined', sender: '@me:x', origin_server_ts: closedAt + 1, content: {membership: 'join'}}
    const theirs = stored(item('theirs', {timestamp: closedAt + 1}))
    for (const last of [change, joined, theirs]) {
      const {chat, late, isTold} = await open([early], {events: [stored(early), last]})
      expect([late(), isTold()]).toEqual([[], false])
      chat.dispose()
    }
  })

  it('isn’t told of after a week, such as a goodbye in a room that was closed long ago', async () => {
    const longAgo = Date.now() - 8 * 24 * HOUR
    const {chat, late, isTold} = await open([mine('goodbye', longAgo + 1)], {closed: longAgo, said: longAgo + 1})
    expect([late(), isTold()]).toEqual([[], false])
    chat.dispose()
  })

  it('asks nothing of a room that has been quiet for a week, but tells of what came yesterday into one that was closed long ago', async () => {
    const longAgo = Date.now() - 30 * 24 * HOUR
    const quiet = await open([], {closed: longAgo, said: longAgo + 1, events: [stored(mine('late', longAgo + 1))]})
    // The list of conversations looks at the last one of each room, and at no more if that's what the engine says.
    expect(quiet.read.mock.calls.filter(([{event_type, limit}]) => event_type === 'm.room.message' && limit !== 1)).toEqual([])
    expect(quiet.accountData).not.toHaveBeenCalled()
    const {chat, late, isTold} = await open([mine('late', closedAt)], {closed: longAgo, said: closedAt})
    expect([late(), isTold()]).toEqual([['late'], true])
    quiet.chat.dispose()
    chat.dispose()
  })

  it('counts two minutes after the closing as in time if another server says when it was, because its clock may differ', async () => {
    const MINUTE = 60_000
    const soon = await open([mine('soon', closedAt + MINUTE)], {closer: '@bea:away.org', said: closedAt + MINUTE})
    expect([soon.late(), soon.isTold()]).toEqual([[], false])
    const later = await open([mine('later', closedAt + 3 * MINUTE)], {closer: '@bea:away.org', said: closedAt + 3 * MINUTE})
    expect([later.late(), later.isTold()]).toEqual([['later'], true])
    soon.chat.dispose()
    later.chat.dispose()
  })

  it.each([null, 'x', Infinity])('says nothing if the closing doesn’t say when it was (%s)', async closed => {
    const {chat, late, isTold} = await open([mine('late', closedAt + 1)], {closed: closed as number})
    expect([late(), isTold()]).toEqual([[], false])
    chat.dispose()
  })
})
