import {expect, it} from 'vitest'
import type {MessageShieldView, SendStateView, TimelineItemView} from '@/engine/generated/protocol'
import {toMessage, toTrustIssue} from './engineChat'

const item = (over: object) => ({
  id: 'x', row: 'message', event_id: '$x', sender: '@b:x', sender_name: 'Bea', is_own: false, timestamp: 5, reactions: [], shield: null, send_state: null,
  content: {kind: 'message', msgtype: 'text', body: 'hi', edited: false}, ...over,
}) as unknown as TimelineItemView
const read = (over: object) => toMessage(item(over), '!r:x', '@me:x')

it('takes over messages and leaves out what isn’t one', () => {
  expect(read({})).toMatchObject({kind: 'm.text', body: 'hi', senderName: 'Bea', status: 'sent', roomId: '!r:x', id: 'x', eventId: '$x'})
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
    .toEqual([{key: '👍', count: 2, mine: true}, {key: '🎉', count: 1, mine: false}])
})

it('says a message failed only when nothing will try again', () => {
  const status = (send_state: Partial<SendStateView>) => read({send_state})?.status
  expect(status({status: 'sending'})).toBe('sending')
  expect(status({status: 'sent'})).toBe('sent')
  expect(status({status: 'failed', recoverable: true})).toBe('waiting')
  expect(status({status: 'failed', recoverable: false})).toBe('failed')
})

it('warns about what one message is, and not about what nearly every message is', () => {
  const issue = (code: MessageShieldView['code'], critical = false) => toTrustIssue({code, critical})
  expect(toTrustIssue(null)).toBeNull()
  expect(issue('unverified_identity')).toBeNull()
  expect(issue('authenticity_not_guaranteed')?.level).toBe('sign')
  expect(issue('sent_in_clear', true)).toEqual({text: 'Not encrypted', level: 'warning'})
  expect(issue('unknown_device')?.level).toBe('note')
})
