import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from 'vitest'
import type {MessageShieldView, SendStateView} from '@/engine/generated/protocol'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'
import {toMessage} from './message'
import {toTrustIssue} from './trust'
import {signingKeys} from '@/engine/status.testing'

const read = (over: object) => toMessage(item('x', over), '!r:x', '@me:x')

it('takes over messages and leaves out what isn’t one', () => {
  expect(read({})).toMatchObject({kind: 'm.text', body: 'x', senderName: 'Bea', status: 'sent', roomId: '!r:x', eventId: '$x'})
  expect(read({sender_name: null})?.senderName).toBe('@b:x')
  expect(read({sender_name_ambiguous: true})?.senderName, 'someone else has the same name').toBe('Bea (@b:x)')
  expect(read({content: {kind: 'image', filename: 'a.png', edited: false}})).toMatchObject({kind: 'm.image', body: 'a.png'})
  expect(read({row: 'state', content: {kind: 'membership'}})).toBeNull()
  expect(read({content: {kind: 'redacted'}})).toBeNull()
})

it('can show the time of a message whose server claims it was sent after the end of time', () => {
  expect(new Date(read({timestamp: Number.MAX_SAFE_INTEGER})!.sentAt).getTime()).not.toBeNaN()
  expect(read({})?.sentAt).toBe(5)
})

it('leaves a trace of messages it can’t show', () => {
  for (const kind of ['poll', 'malformed', 'something_new'])
    expect(read({content: {kind}})).toMatchObject({kind: 'unsupported', body: kind})
})

it('keeps a file’s caption apart from its name', () => {
  expect(read({content: {kind: 'image', filename: 'a.png', caption: 'look', edited: false}})).toMatchObject({body: 'a.png', caption: 'look'})
  expect(read({})?.caption).toBeNull()
})

it('counts reactions and knows which are mine', () => {
  expect(read({reactions: [{key: '👍', senders: ['@b:x', '@me:x']}, {key: '🎉', senders: ['@b:x']}]})?.reactions)
    .toEqual([{key: '👍', count: 2, mine: true, by: ['@b:x', '@me:x']}, {key: '🎉', count: 1, mine: false, by: ['@b:x']}])
})

it('says a message failed only when nothing will try again', () => {
  const status = (send_state: Partial<SendStateView>) => read({send_state})?.status
  expect(status({status: 'sending'})).toBe('sending')
  expect(status({status: 'sent'})).toBe('sent')
  expect(status({status: 'failed', recoverable: true})).toBe('waiting')
  expect(status({status: 'failed', recoverable: false})).toBe('failed')
})

it('says why a file wasn’t sent if it’s too large, whoever noticed', () => {
  const why = (error: string, over: object = {}) => read({send_state: {status: 'failed', recoverable: false, error, blocked: null, ...over}})?.notSentBecause
  const TOO_LARGE = 'It’s larger than the server takes'
  expect(why('the server returned an error: [413 / M_TOO_LARGE] no')).toBe(TOO_LARGE)
  expect(why('The provided media is too large to upload. Maximum upload length is 5 bytes')).toBe(TOO_LARGE)
  expect(why('the server returned an error: [403 / M_FORBIDDEN] no')).toBeNull()
  expect(why('M_TOO_LARGE', {recoverable: true})).toBeNull()
})

it('warns about what one message is, and not about what nearly every message is', () => {
  const issue = (code: MessageShieldView['code'], critical = false) => toTrustIssue({code, critical})
  expect(toTrustIssue(null)).toBeNull()
  expect(issue('unverified_identity')).toBeNull()
  expect(issue('authenticity_not_guaranteed')?.level).toBe('sign')
  expect(issue('sent_in_clear', true)).toEqual({text: 'Not encrypted', level: 'warning'})
  expect(issue('unknown_device')?.level).toBe('note')
})

it('keeps an answer in its thread when the message it answers was kept from an earlier start', async () => {
  const send = vi.fn(async () => null)
  const {engine} = fakeEngine({
    account: {setReadReceipts: async () => null}, messages: {send},
    timeline: {subscribeRoomList: async () => ({subscription: 1}), subscribe: async () => ({subscription: 2, items: [item('1'), item('2', {thread_root: '$root'})]}), unsubscribe: async () => null},
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  const thread = chat.threads.in('!r:x', '$root')
  await vi.waitFor(() => expect(thread.messages('!r:x')).toHaveLength(2))
  // The engine counts from the start each time, so by now another message has its number.
  await thread.sendText('!r:x', {body: 'yes', replyTo: {...thread.messages('!r:x')[1], id: thread.messages('!r:x')[0].id}})
  expect(send).toHaveBeenCalledWith(expect.objectContaining({in_reply_to: '$2', thread_root: '$root'}))
  chat.dispose()
})

it('sends a text without its formatted version if it’s asked to', async () => {
  const send = vi.fn(async () => null)
  const {engine} = fakeEngine({
    account: {setReadReceipts: async () => null}, messages: {send},
    timeline: {subscribeRoomList: async () => ({subscription: 1}), subscribe: async () => ({subscription: 2, items: []}), unsubscribe: async () => null},
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  await chat.sendText('!r:x', {body: '**a**'})
  await chat.sendText('!r:x', {body: '**a**', plain: true})
  expect(send.mock.calls).toEqual([[expect.objectContaining({formatted: '<strong>a</strong>'})], [expect.objectContaining({body: '**a**', formatted: null})]])
  chat.dispose()
})

it('tells somebody who left from somebody who took their name, also in a thread and where one is quoted', async () => {
  const [before, now] = [{sender: '@left:x', sender_name: 'Bea'}, {sender: '@new:x', sender_name: 'bea'}]
  const room = [item('1', before), item('2', now), item('3', {sender: '@kim:x', sender_name: 'Kim', in_reply_to: {event_id: '$1'}})]
  const {engine, emit} = fakeEngine({
    account: {setReadReceipts: async () => null},
    timeline: {
      subscribeRoomList: async () => ({subscription: 1}), unsubscribe: async () => null,
      subscribe: async ({focus}: {focus?: {root_event_id: string}}) => (focus ? {subscription: 3, items: [item('9', {...before, in_reply_to: {event_id: '$2'}})]} : {subscription: 2, items: room}),
    },
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  await vi.waitFor(() => expect(chat.messages('!r:x').map(({senderName}) => senderName)).toEqual(['Bea (@left:x)', 'bea (@new:x)', 'Kim']))
  expect(chat.messages('!r:x')[2].replyTo?.senderName).toBe('Bea (@left:x)')
  await vi.waitFor(() => expect(chat.threads.in('!r:x', '$1').messages('!r:x').map(({eventId, senderName}) => [eventId, senderName])).toEqual([['$1', 'Bea (@left:x)'], ['$9', 'Bea (@left:x)']]))
  expect(chat.threads.in('!r:x', '$1').messages('!r:x')[1].replyTo?.senderName, 'quoted from the room').toBe('bea (@new:x)')
  const [first] = chat.messages('!r:x')
  emit({type: 'timeline_diff', subscription: 2, diffs: [{op: 'push_back', value: item('4', now)}]})
  await vi.waitFor(() => expect(chat.messages('!r:x')).toHaveLength(4))
  expect(chat.messages('!r:x')[0], 'or every row would be drawn again').toBe(first)
  chat.dispose()
})

it('shows what a new thread is about at once, without waiting for the server', async () => {
  const never = () => new Promise(() => {})
  const {engine} = fakeEngine({
    account: {setReadReceipts: async () => null},
    timeline: {
      subscribeRoomList: async () => ({subscription: 1}), unsubscribe: async () => null, refreshThread: never, paginate: never,
      subscribe: async ({focus}: {focus?: object}) => (focus ? {subscription: 3, items: []} : {subscription: 2, items: [item('1'), item('2')]}),
      unreadDiagnostics: never,
    },
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  chat.messages('!r:x')
  await vi.waitFor(() => expect(chat.messages('!r:x')).toHaveLength(2))
  const thread = chat.threads.in('!r:x', '$1')
  expect(thread.messages('!r:x').map(({eventId}) => eventId)).toEqual(['$1'])
  expect(thread.history.hasOlder('!r:x')).toBe(false)
  expect(await thread.reading.firstUnread('!r:x')).toBeNull()
  expect(thread.history.isBehind('!r:x'), 'so nothing counts as read yet').toBe(true)
  chat.dispose()
})

describe('a thread that’s open', () => {
  const START_OVER = [{op: 'clear'}, {op: 'append', values: [item('2')]}]
  const threadAt = (answerMs: number) => {
    /** By room, or by room and thread. */
    const subscriptions = new Map<string, number>()
    const closed = new Set<number>()
    const refreshThread = vi.fn(() => new Promise(resolve => { setTimeout(() => resolve({added_reply: null, complete: true}), answerMs) })) // eslint-disable-line tests/no-waiting -- a server that’s slow, and the test that wants that lets the time pass itself
    const {engine, emit} = fakeEngine({
      account: {setReadReceipts: async () => null},
      timeline: {
        refreshThread, subscribeRoomList: async () => ({subscription: 1}),
        unsubscribe: async ({subscription}: {subscription: number}) => void closed.add(subscription),
        subscribe: async ({room_id, focus}: {room_id: string; focus?: {root_event_id: string}}) => {
          const subscription = 2 + subscriptions.size
          subscriptions.set([room_id, focus?.root_event_id].filter(Boolean).join(' '), subscription)
          return {subscription, items: [item('1')]}
        },
      },
    })
    const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
    const startOver = (place: string) => {
      const subscription = subscriptions.get(place)!
      if (!closed.has(subscription)) emit({type: 'timeline_diff', subscription, diffs: START_OVER})
    }
    const write = () => emit({type: 'timeline_diff', subscription: subscriptions.get('!r:x $root')!, diffs: [{op: 'push_back', value: item('3')}]})
    return {chat, thread: chat.threads.in('!r:x', '$root'), refreshThread, startOver, write}
  }

  it('says that it’s behind before it has caught up, however short that is', async () => {
    vi.useFakeTimers()
    const {chat, thread, startOver, write} = threadAt(20)
    const isBehind = () => thread.history.isBehind('!r:x')
    thread.messages('!r:x')
    await vi.advanceTimersByTimeAsync(1000)
    expect(isBehind()).toBe(false)
    for (const place of ['!r:x $root', '!r:x']) {
      // Something else has just been drawn, so the next drawing would wait.
      write()
      await vi.advanceTimersByTimeAsync(0)
      const drawn: boolean[] = []
      const stop = chat.subscribe(() => drawn.push(isBehind()))
      startOver(place)
      await vi.advanceTimersByTimeAsync(1000)
      expect(drawn[0], `after a gap in ${place}`).toBe(true)
      expect(drawn.at(-1)).toBe(false)
      stop()
    }
    chat.dispose()
    vi.useRealTimers()
  })

  it('hears of a gap in its room, also when somebody has been in many others since', async () => {
    const {chat, thread, refreshThread, startOver} = threadAt(0)
    thread.messages('!r:x')
    for (const other of ['!a:x', '!b:x', '!c:x', '!d:x', '!e:x', '!f:x']) {
      chat.messages(other)
      thread.messages('!r:x')
    }
    await vi.waitFor(() => expect(thread.history.isBehind('!r:x')).toBe(false))
    refreshThread.mockClear()
    startOver('!r:x')
    expect(thread.history.isBehind('!r:x')).toBe(true)
    await vi.waitFor(() => expect(refreshThread).toHaveBeenCalledOnce())
    chat.dispose()
  })
})

describe('having loaded', () => {
  const start = (subscribeRoomList: () => Promise<{subscription: number}> = async () => ({subscription: 1})) => {
    const {engine, emit} = fakeEngine({account: {setReadReceipts: async () => null}, timeline: {subscribeRoomList, unsubscribe: async () => null}})
    const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
    onTestFinished(() => chat.dispose())
    return {chat, sync: (state: string) => emit({type: 'sync_status', state}), list: (values: object[]) => emit({type: 'room_list_diff', subscription: 1, diffs: [{op: 'reset', values}]})}
  }

  it.each(['live', 'offline'])('waits for the list that the engine had kept, though it’s %s already', async state => {
    const {chat, sync, list} = start()
    await Promise.resolve()
    sync(state)
    expect(chat.ready(), 'or it would say that there are no chats, and forget their names for notifications').toBe(false)
    list([])
    await vi.waitFor(() => expect(chat.ready()).toBe(true))
  })

  it('shows the chats that were kept without waiting for the server', async () => {
    const {chat, sync, list} = start()
    sync('syncing')
    list([{room_id: '!r:x', name: 'Holiday plans'}])
    await vi.waitFor(() => expect(chat.ready()).toBe(true))
  })

  it('waits for the server when nothing was kept', async () => {
    const {chat, sync, list} = start()
    await Promise.resolve()
    list([])
    sync('syncing')
    expect(chat.ready()).toBe(false)
    sync('offline')
    expect(chat.ready()).toBe(true)
  })

  it('goes by the last message in a chat of one’s own bridge, also if it’s known only after the list that it’s one', async () => {
    const [ME, FAY] = ['@me:x', '@fay:own.bridge']
    const [said, joining] = [item('said', {sender: FAY, sender_name: 'Fay', is_own: false, timestamp: 100}), item('joined', {sender: ME, is_own: true, timestamp: 5000, content: {kind: 'membership', user_id: ME, change: 'joined'}})]
    const bridges = Promise.withResolvers<object>()
    const {engine, emit} = fakeEngine({
      account: {setReadReceipts: async () => null, data: ({event_type: type}: {event_type: string}) => (type === 'dev.achat.invitations' ? bridges.promise : Promise.resolve({}))},
      timeline: {subscribeRoomList: async () => ({subscription: 1}), unsubscribe: async () => null, subscribe: async () => ({subscription: 2, items: [said, joining], read_marker: null}), paginate: async () => ({reached_end: true, added: false})},
    })
    const chat = createEngineChat(engine, {userId: ME, deviceId: 'D'})
    onTestFinished(() => chat.dispose())
    await Promise.resolve()
    emit({type: 'room_list_diff', subscription: 1, diffs: [{op: 'reset', values: [{room_id: '!r:x', display_name: 'Fay', state: 'joined', room_kind: 'text', is_direct: true, direct_targets: [FAY], tags: [], counts: {}, notification: {},
      latest_event: {sender: ME, own: true, sender_label: null, kind: 'text', body: '', timestamp: 5000, sending: false, event_id: '$joined'}}]}]})
    await vi.waitFor(() => expect(chat.rooms()).toHaveLength(1))
    expect(chat.rooms()[0].preview).toBe('')
    bridges.resolve({servers: ['own.bridge']})
    await vi.waitFor(() => expect(chat.rooms()[0].preview).toBe('said'))
  })

  it('doesn’t wait for a list that can’t be had', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const {promise, reject} = Promise.withResolvers<never>()
    const {chat, sync} = start(() => promise)
    sync('live')
    const seen: boolean[] = []
    chat.subscribe(() => seen.push(chat.ready()))
    await vi.waitFor(() => expect(seen).toContain(false))
    reject(new Error('no'))
    await vi.waitFor(() => expect(seen.at(-1), 'and whoever shows it hears of it').toBe(true))
  })
})

it('asks to verify somebody where the engine does, and writes to them where they are', async () => {
  const [ME, BEA] = ['@me:x', '@bea:x']
  const view = (room_id: string, timestamp: number) => ({
    room_id, display_name: 'Bea', display_avatar_url: null, state: 'joined', room_kind: 'text', is_direct: true, direct_targets: [BEA], tags: [], encrypted: true, is_tombstoned: false,
    counts: {unread: 0, notifying: 0, highlight: 0, marked: false}, notification: {room: null, default: 'all'}, unread: 0, group_members: [],
    latest_event: {own: true, sending: false, kind: 'text', body: 'hi', timestamp, event_id: '$1', sender: ME, sender_label: null, emotes: []},
  })
  const [invite, requestVerification] = [vi.fn(async () => null), vi.fn(async () => 'flow')]
  const {engine, emit} = fakeEngine({
    account: {setReadReceipts: async () => null, data: async () => null, inviteTriage: async () => []}, timeline: {subscribeRoomList: async () => ({subscription: 1}), events: async () => []},
    encryption: {status: async () => ({verification: 'verified', signing_keys: signingKeys(true), recovery: 'enabled'}), requestVerification},
    rooms: {createDm: async () => '!old', invite},
    room_state: {fullState: async ({room_id}: {room_id: string}) => [ME, BEA].map(id => ({type: 'm.room.member', state_key: id, content: {membership: id === BEA && room_id === '!old' ? 'leave' : 'join'}}))},
  })
  const chat = createEngineChat(engine, {userId: ME, deviceId: 'D'})
  await vi.waitFor(() => {
    emit({type: 'room_list_diff', subscription: 1, diffs: [{op: 'reset', values: [view('!old', 1), view('!new', 2)]}]} as never)
    expect(chat.rooms()).toHaveLength(2)
  })
  expect(await chat.joining.direct(BEA)).toBe('!new')
  expect(invite).not.toHaveBeenCalled()
  await chat.verifyPerson.start(BEA)
  expect(requestVerification).toHaveBeenCalledWith({user_id: BEA})
  expect(invite, 'or a request would be called off in the wrong chat').toHaveBeenCalledExactlyOnceWith({room_id: '!old', user_id: BEA})
  chat.dispose()
})

describe('starting a chat before the engine has said which rooms there are', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers()
  })
  afterEach(() => void vi.useRealTimers())
  const begin = (rooms: object[], subscribeRoomList = async () => ({subscription: 1})) => {
    const createDm = vi.fn(async () => '!new:x')
    const {engine, emit} = fakeEngine({
      timeline: {subscribeRoomList}, rooms: {createDm},
      account: {setReadReceipts: async () => null, data: async () => null, inviteTriage: async () => [{room_id: '!theirs:x', inviter: '@b:x'}]},
      room_state: {fullState: async () => ['@me:x', '@b:x'].map(state_key => ({type: 'm.room.member', state_key, content: {membership: 'join'}}))},
    })
    const answers = new Set<(answered: boolean) => void>()
    vi.mocked(engine.onRoomsAnswered).mockImplementation(listener => {
      answers.add(listener)
      return () => void answers.delete(listener)
    })
    const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
    onTestFinished(() => chat.dispose())
    const list = () => emit({type: 'room_list_diff', subscription: 1, diffs: [{op: 'reset', values: rooms.map(room => ({room_kind: 'room', is_direct: true, direct_targets: ['@b:x'], latest_event: null, ...room}))}]})
    return {opened: chat.joining.direct('@b:x'), createDm, list, emit, answer: () => answers.forEach(hear => hear(true))}
  }

  it.each([['the chat with them', {room_id: '!old:x', state: 'joined', encrypted: true}], ['their invitation', {room_id: '!theirs:x', state: 'invited'}]])('leads to %s', async (_, room) => {
    const {opened, createDm, list} = begin([room])
    const led = vi.fn()
    void opened.then(led)
    await vi.advanceTimersByTimeAsync(100)
    list()
    await vi.advanceTimersByTimeAsync(100)
    expect(led).toHaveBeenCalledExactlyOnceWith(room.room_id)
    expect(createDm).not.toHaveBeenCalled()
  })

  it('leads to the chat with them on a new device too, which has no rooms until the server has answered', async () => {
    const {opened, createDm, list, emit} = begin([{room_id: '!old:x', state: 'joined', encrypted: true}])
    await vi.advanceTimersByTimeAsync(0)
    emit({type: 'room_list_diff', subscription: 1, diffs: [{op: 'reset', values: []}]})
    await vi.advanceTimersByTimeAsync(500)
    list()
    await vi.advanceTimersByTimeAsync(100)
    expect(createDm).not.toHaveBeenCalled()
    expect(await opened).toBe('!old:x')
  })

  it('makes one if there are no rooms, once the server’s news is in the list', async () => {
    const {createDm, list, emit, answer} = begin([])
    await vi.advanceTimersByTimeAsync(0)
    list()
    emit({type: 'sync_status', state: 'live'})
    await vi.advanceTimersByTimeAsync(100)
    expect(createDm).not.toHaveBeenCalled()
    answer()
    await vi.advanceTimersByTimeAsync(1500)
    expect(createDm).toHaveBeenCalledOnce()
  })
  it('doesn’t wait for long if the engine can’t say', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    const {createDm} = begin([], async () => { throw new Error('broken') })
    await vi.advanceTimersByTimeAsync(5000)
    expect(createDm).toHaveBeenCalledOnce()
  })
})

it('notes a room that this person leaves, before anyone can invite them again', async () => {
  const order: string[] = []
  const {engine} = fakeEngine({
    timeline: {subscribeRoomList: async () => 1, unsubscribe: async () => null},
    account: {setReadReceipts: async () => null, data: async () => ({servers: ['bridge.example.org']}), setData: async ({content}: {content: {rooms: string[]}}) => { order.push(...content.rooms); return null }},
    members: {kick: async () => { order.push(localStorage.getItem('achat.left-room @me:x') ?? 'not noted'); return null }},
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  await vi.waitFor(() => expect(chat.invitations.servers()).toEqual(['bridge.example.org']))
  await chat.joining.leave('!left:x')
  await vi.waitFor(() => expect(order).toEqual(['["!left:x"]', '!left:x']))
  chat.dispose()
})

it('says of a new reaction what it’s to, without opening its room', async () => {
  const mine = {event_id: '$mine', type: 'm.room.message', sender: '@me:x', content: {msgtype: 'm.text', body: 'See you at 8'}}
  const subscribe = vi.fn(async () => ({subscription: 2, items: [item('mine', {sender: '@me:x', is_own: true, content: {kind: 'message', msgtype: 'text', body: 'See you at 9', html: 'See you at 9', edited: true}})]}))
  const events = vi.fn<(where: {event_type: string}) => Promise<never[]>>(async () => [])
  const {engine, emit} = fakeEngine({
    account: {setReadReceipts: async () => null},
    members: {list: async () => [{user_id: '@ann:x', display_name: 'Anna'}]},
    timeline: {subscribeRoomList: async () => ({subscription: 1}), subscribe, unsubscribe: async () => null, events, eventSource: async () => ({source: JSON.stringify(mine)}), unreadDiagnostics: async () => ({main: {receipt_event_id: null}, threads: []})},
  })
  localStorage.setItem('achat.reactions @me:x', JSON.stringify({since: 0, waiting: [], done: []}))
  onTestFinished(() => localStorage.clear())
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  onTestFinished(() => chat.dispose())
  await Promise.resolve()
  emit({type: 'room_list_diff', subscription: 1, diffs: [{op: 'reset', values: [{room_id: '!r:x', encrypted: false, display_name: 'Lake', state: 'joined', room_kind: 'text', direct_targets: [], tags: [], counts: {}, notification: {}, latest_event: null}]}]})
  emit({type: 'widget_room_event', event: {event_id: '$r', type: 'm.reaction', room_id: '!r:x', sender: '@ann:x', origin_server_ts: 5, content: {'m.relates_to': {rel_type: 'm.annotation', event_id: '$mine', key: '❤️'}}}})
  await vi.waitFor(() => expect(chat.rooms()[0].newReaction).toEqual({who: 'Anna', key: '❤️', text: 'See you at 8', at: 5}))
  expect(subscribe).not.toHaveBeenCalled()
  events.mockClear()
  chat.messages('!r:x')
  await vi.waitFor(() => expect(chat.rooms()[0].newReaction?.text, 'as it is in the open room').toBe('See you at 9'))
  chat.newReactions.lookingAt('!r:x')
  expect(chat.rooms()[0].newReaction).toBeNull()
  await vi.waitFor(() => expect(events.mock.calls.map(([{event_type: type}]) => type), 'and it looks for more').toContain('m.reaction'))
})

it.each(['the room', 'its thread'])('knows what the other one has read also when it’s known only after the messages whose chat it is, when %s is here first', async first => {
  const roomIsHere = Promise.withResolvers<void>()
  if (first === 'the room') roomIsHere.resolve()
  const mine = (id: string, over: object = {}) => item(id, {sender: '@me:x', is_own: true, read_by: ['@b:x'], ...over})
  let looks = 0
  const counted = Object.defineProperty(mine('one'), 'read_by', {get: () => {
    looks++
    return ['@b:x']
  }})
  const {engine, emit} = fakeEngine({
    account: {setReadReceipts: async () => null},
    timeline: {
      subscribeRoomList: async () => ({subscription: 1}), unsubscribe: async () => null, unreadDiagnostics: async () => ({main: {receipt_event_id: null}, threads: []}),
      subscribe: async ({focus}: {focus?: object}) => {
        if (focus) return {subscription: 3, items: [mine('reply', {thread_root: '$root'})]}
        await roomIsHere.promise
        return {subscription: 2, items: [counted, mine('unread', {timestamp: 6, read_by: []})]}
      },
      refreshThread: async () => ({added_reply: null, complete: true}),
    },
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  onTestFinished(() => chat.dispose())
  onTestFinished(() => localStorage.clear())
  const list = (over: object) => emit({type: 'room_list_diff', subscription: 1, diffs: [{op: 'reset', values: [{room_id: '!r:x', encrypted: false, display_name: 'Bea', state: 'joined', room_kind: 'text', is_direct: false, direct_targets: [], tags: [], counts: {}, notification: {}, latest_event: null, ...over}]}]})
  await Promise.resolve()
  list({})
  const thread = chat.threads.in('!r:x', '$root')
  const marks = () => [chat, thread].map(one => one.messages('!r:x').map(({read}) => read))
  await vi.waitFor(() => expect(marks()).toEqual([first === 'the room' ? [null, null] : [], [null]]))
  list({is_direct: true, direct_targets: ['@b:x']})
  roomIsHere.resolve()
  await vi.waitFor(() => expect(marks()).toEqual([[true, false], [true]]))
  const before = looks
  list({is_direct: true, direct_targets: ['@b:x'], display_name: 'Beatrice'})
  await vi.waitFor(() => expect(chat.room('!r:x')!.name).toBe('Beatrice'))
  expect(looks, 'nothing is gone through again for any other news of the list').toBe(before)
  list({is_direct: true, direct_targets: ['@somebody-else:x']})
  await vi.waitFor(() => expect(marks()).toEqual([[false, false], [false]]))
})

it('keeps the last five rooms ready, each with the thread that was open beside it, and no more', async () => {
  const open = new Map<number, string>()
  const asked: string[] = []
  let count = 1
  const {engine} = fakeEngine({
    account: {setReadReceipts: async () => null},
    timeline: {
      subscribeRoomList: async () => ({subscription: 1}),
      subscribe: async ({room_id, focus}: {room_id: string; focus?: {root_event_id: string}}) => {
        const place = [room_id, ...focus ? [focus.root_event_id] : []].join(' ')
        asked.push(place)
        open.set(++count, place)
        return {subscription: count, items: []}
      },
      unsubscribe: async ({subscription}: {subscription: number}) => void open.delete(subscription),
    },
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  onTestFinished(() => chat.dispose())
  const visit = (name: string, threadId = '$t') => {
    chat.messages(`!${name}:x`)
    chat.threads.in(`!${name}:x`, threadId).messages(`!${name}:x`)
  }
  const five = ['a', 'b', 'c', 'd', 'e']
  const placesOf = (names: readonly string[]) => names.flatMap(name => [`!${name}:x`, `!${name}:x $t`])
  five.forEach(name => visit(name))
  await vi.waitFor(() => expect([...open.values()].toSorted()).toEqual(placesOf(five)))
  asked.length = 0
  five.forEach(name => visit(name))
  expect(asked, 'so going back to any of them waits for nothing').toEqual([])
  visit('f')
  await vi.waitFor(() => expect([...open.values()].toSorted()).toEqual(placesOf([...five.slice(1), 'f'])))
  for (let i = 0; i < 20; i++) visit('f', `$${i}`)
  await vi.waitFor(() => expect(open.size, 'of one room').toBe(6))
  expect([...open.values()]).toContain('!f:x')
  for (let i = 0; i < 20; i++) chat.around.in('!f:x', `$${i}`).messages('!f:x')
  await vi.waitFor(() => expect([...open.values()], 'older places do count').toHaveLength(5))
})

it('goes on with what waits for a change to be told, also if somebody who hears of it changes something at once', async () => {
  const {engine} = fakeEngine({
    account: {setReadReceipts: async () => null},
    timeline: {subscribeRoomList: async () => ({subscription: 1}), roomEventRelations: async () => ({chunk: []})},
    room_state: {accountData: async () => null, sendEvent: async () => '$1', fullState: async () => [], eventsRaw: async () => []},
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  let left = 5
  chat.subscribe(() => { if (left-- > 0) chat.values.put('!r:x', 'n', left).catch(() => {}) })
  await Promise.all([1, 2, 3].map(n => chat.roomExtensions.remove('!r:x', `x${n}`)))
  chat.dispose()
})
