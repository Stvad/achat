import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {refusal} from './engine.testing'
import {forgetReactions} from './keptReactions'
import {ANN, createWorld, ME, ROOM} from './newReactions.testing'

const LIVE = {type: 'sync_status', state: 'live'}
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers({now: 500})
  localStorage.clear()
})
afterEach(() => void vi.useRealTimers())

/** This person has written, somebody else reacts, and achat hears of it. */
const start = async (over: Parameters<ReturnType<typeof createWorld>['react']>[2] = {}, key = '❤️') => {
  const made = createWorld()
  const mine = made.say(ME)
  const chat = made.open()
  const event = made.react(mine, key, over)
  chat.hear(event)
  await settle()
  chat.shown()
  await settle()
  return {...made, chat, mine, event}
}

it('says who reacted with what and to which message, whichever app sent it', async () => {
  const {chat, mine, event} = await start()
  expect(chat.shown().newReaction).toEqual({who: 'Anna', key: '❤️', text: 'See you at 8', at: event.origin_server_ts})
  expect(chat.unseen(ROOM)).toEqual([{eventId: mine, threadId: null, key: '❤️', by: ANN, at: event.origin_server_ts}])
  expect(chat.shown(), 'the same object, or everything would be drawn again').toBe(chat.shown())
  expect(chat.unseen(ROOM)).toBe(chat.unseen(ROOM))
})

it('knows only those of others to this person’s own messages', async () => {
  const {chat, say, react, mine} = await start()
  const hers = say(ANN)
  for (const event of [
    react(hers, 'a'), react(hers, 'b', {content: {'dev.achat.reacts_to': ME}}), react(mine, 'c', {sender: ME}), react(mine, 'd', {content: {'dev.achat.reacts_to': ANN}}),
    react(mine, ''), {...react(mine, 'e'), content: null}, {...react(mine, 'f'), type: 'm.other'}, {...react(mine, 'g'), content: {'m.relates_to': {rel_type: 'm.reference', event_id: mine, key: 'g'}}},
    {...react(mine, 'h'), origin_server_ts: 'x'}, {...react(mine, 'i'), event_id: undefined},
  ]) chat.hear(event)
  await settle()
  expect(chat.keys()).toEqual(['❤️'])
})

it('finds a message that this device doesn’t have, and in which thread it is', async () => {
  const {world, say, react, redact, open} = createWorld()
  const mine = say(ME, {'m.relates_to': {rel_type: 'm.thread', event_id: '$root'}})
  world.far.add(mine)
  const chat = open()
  chat.hear(react(mine, '🎉'))
  const old = say(ME)
  redact(world.sent.at(-1)!)
  chat.hear(react(old, '👍'))
  await settle()
  expect(chat.unseen(ROOM), 'but not for one that was deleted').toMatchObject([{eventId: mine, threadId: '$root'}])
})

it('takes nothing for new that’s from before this device began', async () => {
  const {world, say, react, open} = createWorld()
  world.now = 100
  const mine = say(ME)
  const chat = open()
  chat.hear(react(mine, '❤️'))
  await settle()
  expect(chat.keys()).toEqual([])
  expect(world.eventSource).not.toHaveBeenCalled()
})

it('is gone from the list once the room was opened, and from the conversation once it was seen', async () => {
  const {chat, mine, react, say} = await start()
  const other = say(ME)
  chat.lookingAt(ROOM)
  expect([chat.shown().newReaction, chat.keys()]).toEqual([null, ['❤️']])
  chat.hear(react(other, '👍'))
  await settle()
  expect([chat.shown().newReaction, chat.keys()], 'the newest first').toEqual([null, ['👍', '❤️']])
  chat.lookingAt(null)
  chat.hear(react(mine, '🎉'))
  await settle()
  expect(chat.shown().newReaction?.key).toBe('🎉')
  chat.seen(ROOM, mine)
  expect([chat.shown().newReaction, chat.keys()]).toEqual([null, ['👍']])
})

it('goes by what was read on another device, unless the room was opened here', async () => {
  const {chat, world, say, react, mine} = await start()
  chat.lookingAt(ROOM)
  chat.lookingAt(null)
  chat.hear(react(mine, '👍'))
  await settle()
  world.receipt = say(ANN)
  chat.shown()
  await settle()
  expect(chat.keys(), 'it’s asked only when something has changed').toEqual(['👍', '❤️'])
  chat.list()
  chat.shown()
  await settle()
  expect([chat.shown().newReaction, chat.keys()]).toEqual([null, ['❤️']])
})

it('doesn’t begin with one that was read by then, as after achat was closed for a while', async () => {
  const {world, say, react, open} = createWorld()
  const mine = say(ME)
  const chat = open()
  const [old, last] = [react(mine, '👍'), react(mine, '❤️')]
  world.receipt = last.event_id
  last.origin_server_ts = 5 // from a server whose clock is behind, so only its id says it
  vi.spyOn(world.sent, 'find')
  chat.hear(old)
  chat.hear({...last, origin_server_ts: 9999})
  await settle()
  expect(chat.keys()).toEqual(['👍'])
})

it('takes one for new that comes while the room is on the screen, though this device then says that it was read', async () => {
  const {world, say, react, open} = createWorld()
  const mine = say(ME)
  const chat = open()
  chat.lookingAt(ROOM)
  const event = react(mine, '❤️')
  chat.hear(event)
  world.receipt = event.event_id
  await settle()
  expect([chat.shown().newReaction, chat.keys()]).toEqual([null, ['❤️']])
})

it('forgets one that was taken back, or whose message was deleted, also while it’s looked up', async () => {
  const {chat, world, say, react, redact, event} = await start()
  chat.hear(redact(event))
  expect(chat.keys()).toEqual([])
  const mine = say(ME)
  const slow = Promise.withResolvers<void>()
  world.answer = () => slow.promise
  const [one, other] = [react(mine, '1'), react(say(ME), '2')]
  chat.hear(one)
  chat.hear(other)
  chat.hear({...redact(one)})
  chat.hear({type: 'm.room.redaction', content: {redacts: (other.content['m.relates_to'] as {event_id: string}).event_id}})
  slow.resolve()
  await settle()
  expect(chat.keys()).toEqual([])
  chat.hear(react(mine, '3'))
  await settle()
  expect(chat.keys()).toEqual(['3'])
})

it('knows them after a restart, also what was seen, but no words', async () => {
  const {chat, mine, react, open} = await start()
  const seen = react(mine, '👍', {event_id: '$seen'})
  chat.lookingAt(ROOM)
  chat.close()
  expect(localStorage.getItem(`achat.reactions ${ME}`)).not.toContain('See you')
  const next = open()
  expect(next.keys()).toEqual(['❤️'])
  next.hear(seen)
  await settle()
  next.shown()
  await settle()
  expect([next.shown().newReaction?.key, next.keys()], 'only the one from before was opened').toEqual(['👍', ['👍', '❤️']])
  next.seen(ROOM, mine)
  next.close()
  const last = open()
  last.hear(seen)
  await settle()
  expect(last.keys()).toEqual([])
  last.close()
  await forgetReactions()
  last.hear(react(mine, '🎉'))
  await settle()
  expect(localStorage.length, 'nothing brings it back after signing out').toBe(0)
})

it.each(['{', '[]', '{"since": 1, "waiting": [{"id": 5}], "done": [7]}'])('begins anew with what makes no sense: %s', kept => {
  localStorage.setItem(`achat.reactions ${ME}`, kept)
  expect(createWorld().open().keys()).toEqual([])
})

it('finds those that nobody told of when their room is opened, since what had been read before', async () => {
  const {world, say, react, redact, open} = createWorld()
  const mine = say(ME)
  react(mine, 'read')
  world.receipt = say(ANN)
  const [, gone] = [react(mine, '❤️'), react(mine, '👍')]
  redact(gone)
  const missed = react(mine, '🎉')
  world.far.add(missed.event_id)
  const chat = open()
  chat.lookingAt(ROOM)
  chat.follow(0)
  world.receipt = say(ANN) // this device has said so
  await settle()
  expect(chat.keys()).toEqual(['❤️'])
  world.far.clear()
  chat.follow(0)
  await settle()
  expect(chat.keys(), 'nothing was loaded').toEqual(['❤️'])
  chat.follow(1)
  await settle()
  expect(chat.keys()).toEqual(['🎉', '❤️'])
  chat.seen(ROOM, mine)
  chat.follow(2)
  await settle()
  expect(chat.keys()).toEqual([])
})

it('notices when opening a room that one was taken back meanwhile', async () => {
  const {chat, world, redact, event} = await start()
  redact(event) // and nobody tells
  world.answer = async () => {}
  chat.follow(0)
  await settle()
  expect(chat.keys()).toEqual([])
})

it('tries again with the next connection, but not what the server refuses', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, say, react, open} = createWorld()
  const mine = say(ME)
  world.far.add(mine)
  const chat = open()
  world.eventSource.mockRejectedValueOnce(new Error('offline'))
  chat.hear(react(mine, '❤️'))
  await settle()
  expect(chat.keys()).toEqual([])
  chat.emit(LIVE)
  await settle()
  expect(chat.keys()).toEqual(['❤️'])
  world.eventSource.mockRejectedValueOnce(refusal(404))
  chat.hear(react(mine, '👍'))
  await settle()
  chat.emit(LIVE)
  await settle()
  expect(chat.keys()).toEqual(['❤️'])
})

it('isn’t held up by an answer that never comes, and has one that comes late only once', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, say, react, open} = createWorld()
  const [mine, near] = [say(ME), say(ME)]
  world.far.add(mine)
  const chat = open()
  const slow = Promise.withResolvers<{source: string}>()
  world.eventSource.mockReturnValueOnce(slow.promise)
  chat.hear(react(mine, '❤️'))
  chat.hear(react(near, '👍'))
  await vi.advanceTimersByTimeAsync(20_000)
  expect(chat.keys()).toEqual(['👍'])
  slow.resolve({source: JSON.stringify(world.sent[0])})
  await settle()
  expect(chat.keys()).toEqual(['👍', '❤️'])
  chat.emit(LIVE)
  await settle()
  expect(chat.keys()).toEqual(['👍', '❤️'])
})

it('shows nothing until the words are known, then goes on without them if there are none', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, say, react, open} = createWorld()
  const mine = say(ME)
  const chat = open()
  world.quote = {state: 'unknown', text: '', trustIssue: null}
  const answer = Promise.withResolvers<void>()
  world.load.mockReturnValueOnce(answer.promise)
  chat.hear(react(mine, '❤️'))
  await settle()
  chat.shown()
  await settle()
  expect(chat.shown().newReaction).toBeNull()
  answer.reject(new Error('offline'))
  await settle()
  expect(chat.shown().newReaction).toMatchObject({who: 'Anna', text: ''})
  expect(world.load).toHaveBeenCalledOnce()
  chat.emit(LIVE)
  chat.shown()
  expect(world.load).toHaveBeenCalledTimes(2)
  world.quote = {state: 'known', text: 'made up', trustIssue: {level: 'warning', text: ''}}
  expect(chat.shown().newReaction?.text, 'not what may not be this person’s').toBe('')
  world.quote = {state: 'gone', text: '', trustIssue: null}
  expect(chat.shown().newReaction?.text).toBe('')
})

it.each([['mxc://x/y', ''], ['  \u202Ea\nb ', 'a b'], ['x'.repeat(99), 'x'.repeat(30)]])('says no more of what somebody reacted with than fits: %j', async (key, shown) => {
  const {chat} = await start({}, key)
  expect(chat.shown().newReaction?.key).toBe(shown)
})
