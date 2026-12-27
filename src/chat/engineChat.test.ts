import {expect, it, vi} from 'vitest'
import type {MessageShieldView, SendStateView} from '@/engine/generated/protocol'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'
import {toMessage} from './message'
import {toTrustIssue} from './trust'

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
  for (const kind of ['poll', 'call_invite', 'malformed', 'something_new'])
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
