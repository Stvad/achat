import {expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {fakeEngine} from './engine.testing'
import type {OwnMessage} from './message'
import {createOneMessage} from './oneMessage'

const ROOM = '!a:x'
const item = (over: object = {}) => ({id: '1', row: 'message', event_id: '$1', transaction_id: null, sender: '@ann:x', is_own: false, timestamp: 1, reactions: [], send_state: null, shield: null, content: {kind: 'message', msgtype: 'text', body: 'code'}, ...over}) as unknown as TimelineItemView
const FILE = {kind: 'file', filename: 'x.js', source: 'mxc://x/1', caption: null, mimetype: 'text/javascript', size: 1}
const look = (items: TimelineItemView[], source: object, {encrypted = true as boolean | null, shown = null as OwnMessage | null} = {}) => {
  const eventItems = vi.fn(async () => items)
  const {engine} = fakeEngine({timeline: {eventItems, eventSource: async () => ({source: JSON.stringify(source), encrypted: true, encryption: JSON.stringify({verification_state_now: 'Verified'}), original_source: null})}})
  const one = createOneMessage({engine, userId: '@me:x', rooms: () => [{room_id: ROOM, encrypted}] as never}, () => shown)
  return {eventItems, asked: one(ROOM, '$1')}
}
const said = (body: string, sender = '@ann:x') => ({sender, content: {msgtype: 'm.text', body}})

it('is as it’s on the screen, and nobody is asked then', async () => {
  const {eventItems, asked} = look([], {}, {shown: {id: 'shown', body: 'as shown'} as OwnMessage})
  expect([await asked, eventItems.mock.calls]).toEqual([expect.objectContaining({body: 'as shown'}), []])
})

it.each<[string, object, object, boolean | null, boolean]>([
  ['the same text', {}, said('code'), true, false],
  ['another text, such as before an edit', {}, said('before'), true, true],
  ['another sender', {}, said('code', '@evil:x'), true, true],
  ['the same file', {content: FILE}, {sender: '@ann:x', content: {url: 'mxc://x/1', body: 'x'}}, true, false],
  ['another file', {content: FILE}, {sender: '@ann:x', content: {url: 'mxc://x/2', body: 'x.js'}}, true, true],
  ['no file', {content: FILE}, {sender: '@ann:x', content: {body: 'x.js'}}, true, true],
  ['another text where nothing is encrypted', {}, said('before'), false, false],
])('warns if what’s known of who sent it isn’t about the same message: %s', async (_, shown, source, encrypted, warns) => {
  const {trustIssue} = await look([item(shown)], source, {encrypted}).asked
  expect(trustIssue?.level === 'warning').toBe(warns)
})

it('takes no other message for it', async () => {
  await expect(look([item({event_id: '$2'})], said('code')).asked).rejects.toThrow('isn’t there any more')
  await expect(look([], said('code')).asked).rejects.toThrow('isn’t there any more')
})
