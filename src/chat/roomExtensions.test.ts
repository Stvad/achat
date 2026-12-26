import {expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createRoomExtensions} from './roomExtensions'

const ROOM = '!a:x'
const TYPE = 'dev.achat.room.extension'
const pointer = (id: string, event: unknown = '$1', sender = '@ann:x') => ({type: TYPE, state_key: id, sender, content: {event}})
const member = (user_id: string, power_level: number) => ({user_id, display_name: user_id.slice(1, 4), power_level, membership: 'join', avatar_url: null})
const code = {id: 'a', eventId: '$1', addedBy: '@ann:x'}

const start = ({over = {}, level = 50, needed = {}, encrypted = false, event = {}, state = null}: {
  over?: Record<string, (params: never) => unknown>; level?: number; needed?: Record<string, number>; encrypted?: boolean; event?: object; state?: unknown
} = {}) => {
  let pointers: unknown[] = []
  const eventsRaw = vi.fn(async () => pointers)
  const sendEvent = vi.fn(async ({state_key, content}: {state_key: string; content: {event?: string}}) => { pointers = [{...pointer(state_key), content}] })
  const sendRawEvent = vi.fn(async (sent: {content: {body: string}}) => `$sent-${sent.content.body.length > 0}`)
  const source = {sender: '@ann:x', content: {body: 'Added', 'dev.achat.extension': {source: 'export default 1'}}, ...event}
  const {engine, emit} = fakeEngine({
    room_state: {eventsRaw, sendEvent, ...over}, messages: {sendRawEvent},
    timeline: {eventSource: async () => ({source: JSON.stringify(source), encrypted: state !== null, encryption: JSON.stringify({verification_state_now: state})})},
    members: {
      permissions: async () => ({own_power_level: level}), powerLevels: async () => ({state_default: 50, events: needed}),
      list: async () => [member('@ann:x', 100), member('@bob:x', 50), member('@cat:x', 0)],
    },
  })
  const changed = vi.fn(async () => {})
  const core = {engine, changed, userId: '@ann:x', rooms: () => [{room_id: ROOM, encrypted}], onDispose: () => {}} as unknown as ChatCore
  return {
    extensions: createRoomExtensions(core), changed, eventsRaw, sendEvent, sendRawEvent,
    others: (next: unknown[], room = ROOM) => {
      pointers = next
      emit({type: 'room_list_diff', diffs: [{op: 'set', index: 0, value: {room_id: room}}]})
    },
    inConversation: (next: unknown[], item: object = pointed) => {
      pointers = next
      emit({type: 'timeline_diff', diffs: [{op: 'push_back', value: item}]})
    },
  }
}
const pointed = {content: {kind: 'state_event', event_type: TYPE}}
const settle = () => new Promise(resolve => setTimeout(resolve))

it('reads once what a room carries, and follows what others change', async () => {
  const {extensions, changed, eventsRaw, others} = start()
  others([pointer('b', '$2'), pointer('a')])
  expect(eventsRaw, 'nobody opened this room').not.toHaveBeenCalled()
  expect(extensions.list(ROOM)).toEqual([])
  extensions.refresh(ROOM)
  await settle()
  const list = extensions.list(ROOM)
  expect(list).toEqual([code, {...code, id: 'b', eventId: '$2'}])
  expect(eventsRaw).toHaveBeenCalledOnce()
  others([pointer('a'), pointer('b', '$2')])
  await settle()
  expect(extensions.list(ROOM), 'the same until something changes').toBe(list)
  expect(changed).toHaveBeenCalledOnce()
  others([{...pointer('a'), content: {}}])
  await settle()
  expect(extensions.list(ROOM), 'removed').toEqual([])
})

it.each([[null], [7], [{}], [{...pointer('a'), content: null}], [pointer('a', 5)], [pointer('a', '')], [pointer('')], [{...pointer('a'), sender: undefined}]])(
  'takes %j from someone else for nothing', async raw => {
    const {extensions, others} = start()
    others([raw])
    extensions.refresh(ROOM)
    await settle()
    expect(extensions.list(ROOM)).toEqual([])
  })

it('keeps the newest answer when an older one is slower', async () => {
  const answers: ((state: unknown[]) => void)[] = []
  const {extensions, others} = start({over: {eventsRaw: () => new Promise(resolve => answers.push(resolve))}})
  extensions.refresh(ROOM)
  others([])
  answers[1]([pointer('new')])
  answers[0]([pointer('old')])
  await settle()
  expect(extensions.list(ROOM).map(({id}) => id)).toEqual(['new'])
})

it('says who sent the code and who added it, if that’s someone else', async () => {
  expect(await start().extensions.load(ROOM, code)).toEqual({source: 'export default 1', writtenBy: 'ann', addedBy: null, mayStillChange: true, trustIssue: null})
  expect(await start().extensions.load(ROOM, {...code, addedBy: '@bob:x'})).toMatchObject({writtenBy: 'ann', addedBy: 'bob', mayStillChange: true})
})

it.each([['@cat:x', '@ann:x'], ['@ann:x', '@cat:x'], ['@left:x', '@ann:x'], ['@ann:x', '@left:x']])('says so if %s, who sent it, or %s, who added it, may not any more', async (sender, addedBy) => {
  const {extensions} = start({event: {sender}})
  expect((await extensions.load(ROOM, {...code, addedBy})).mayStillChange).toBe(false)
})

it('warns about code that isn’t encrypted in a room that is', async () => {
  expect((await start({encrypted: true}).extensions.load(ROOM, code)).trustIssue).toMatchObject({level: 'warning'})
})

it('says so if you haven’t verified whoever sent the code', async () => {
  const load = (state: unknown) => start({encrypted: true, state}).extensions.load(ROOM, code)
  expect((await load({Unverified: 'UnverifiedIdentity'})).trustIssue).toEqual({text: 'You haven’t verified this person', level: 'note'})
  expect((await load('Verified')).trustIssue).toBeNull()
})

it.each([[{}], [{content: null}], [{content: {body: 'x'}}], [{content: {'dev.achat.extension': {source: 7}}}]])('has no code when the message is %j', async event => {
  const {extensions} = start({event: {content: {}, ...event}})
  await expect(extensions.load(ROOM, code)).rejects.toThrow('can’t be read')
})

it('sends the code as a message, and lets the room point to it', async () => {
  const {extensions, sendEvent, sendRawEvent} = start()
  await extensions.put(ROOM, {name: 'Links', source: 'x'}, 'a')
  expect(sendRawEvent.mock.calls[0][0]).toMatchObject({room_id: ROOM, event_type: 'm.room.message', content: {msgtype: 'm.notice', 'dev.achat.extension': {source: 'x'}}})
  expect(sendEvent).toHaveBeenLastCalledWith({room_id: ROOM, event_type: TYPE, state_key: 'a', content: {event: '$sent-true'}})
  await extensions.remove(ROOM, 'a')
  expect(sendEvent).toHaveBeenLastCalledWith({room_id: ROOM, event_type: TYPE, state_key: 'a', content: {}})
})

it('refuses code that’s too long before sending anything', async () => {
  const {extensions, sendRawEvent} = start()
  await expect(extensions.put(ROOM, {name: 'Links', source: 'é'.repeat(23_000)})).rejects.toThrow('too long to send as a message: 47 KB, and 45 KB')
  expect(sendRawEvent).not.toHaveBeenCalled()
  await extensions.put(ROOM, {name: 'Links', source: 'é'.repeat(22_000)})
})

it('hears of a change from the open conversation alone', async () => {
  const {extensions, eventsRaw, inConversation} = start()
  extensions.refresh(ROOM)
  await settle()
  inConversation([pointer('a')], {content: {kind: 'state_event', event_type: 'm.room.topic'}})
  inConversation([pointer('a')], {content: {kind: 'message'}})
  expect(eventsRaw).toHaveBeenCalledOnce()
  inConversation([pointer('a')])
  await settle()
  expect(extensions.list(ROOM)).toEqual([code])
})

it('is done adding only once the engine has it', async () => {
  const {extensions, inConversation} = start({over: {sendEvent: async () => {}}})
  extensions.refresh(ROOM)
  let done = false
  const adding = extensions.put(ROOM, {name: 'Links', source: 'x'}, 'a').then(() => { done = true })
  await settle()
  inConversation([pointer('a', '$older')])
  await settle()
  expect(done).toBe(false)
  inConversation([pointer('a', '$sent-true')])
  await adding
  expect(extensions.list(ROOM)).toEqual([{...code, eventId: '$sent-true'}])
})

it('knows who may change it', async () => {
  const may = (level: number, needed = {}) => start({level, needed}).extensions.mayChange(ROOM)
  expect(await may(50)).toBe(true)
  expect(await may(49)).toBe(false)
  expect(await may(0, {[TYPE]: 0})).toBe(true)
  expect(await may(50, {[TYPE]: 100})).toBe(false)
})
