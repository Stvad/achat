import {expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import {createChanges} from './changes'
import type {ChatCore} from './core'

const message = {id: '1', eventId: '$x', roomId: '!r:x', mine: true, status: 'sent', attachment: {}, kind: 'm.audio'} as Message
const withItem = (content: object | null) => {
  const edit = vi.fn(async () => null)
  const core = {engine: {rpc: {messages: {edit}}}, item: () => content && ({content} as TimelineItemView)} as unknown as ChatCore
  return {edit, changes: createChanges(core)}
}

it('adds text to a file that has none', async () => {
  const {edit, changes} = withItem({kind: 'audio', caption: null})
  expect(await changes.addCaption(message, {body: 'hello'})).toBe(true)
  expect(edit).toHaveBeenCalledExactlyOnceWith({room_id: '!r:x', event_id: '$x', body: 'hello', media_caption: true})
})

it.each([
  ['has text by now', {kind: 'audio', caption: 'mine'}],
  ['was deleted', {kind: 'redacted'}],
  ['isn’t loaded, so it can’t be told', null],
])('doesn’t when it %s', async (_when, content) => {
  const {edit, changes} = withItem(content)
  expect(await changes.addCaption(message, {body: 'hello'})).toBe(false)
  expect(edit).not.toHaveBeenCalled()
})

it('formats the text of a file like any other, and tells who is mentioned', async () => {
  const {edit, changes} = withItem(null)
  await changes.setCaption(message, {body: '**look**, @Ann', mentions: [{userId: '@ann:x', text: '@Ann'}]})
  expect(edit).toHaveBeenCalledWith(expect.objectContaining({media_caption: true, mentions: ['@ann:x'], formatted: expect.stringContaining('<strong>look</strong>') as string}))
  await changes.setCaption(message, null)
  expect(edit).toHaveBeenLastCalledWith(expect.objectContaining({media_caption: true, body: ''}))
})

it('tells who is mentioned in a transcript', async () => {
  const {edit, changes} = withItem({kind: 'audio', caption: null})
  await changes.addCaption(message, {body: '@Ann, 2 *times* 3', mentions: [{userId: '@ann:x', text: '@Ann'}]})
  expect(edit).toHaveBeenCalledExactlyOnceWith({room_id: '!r:x', event_id: '$x', body: '@Ann, 2 *times* 3', mentions: ['@ann:x'], media_caption: true})
})

it('adds a transcript as it is, because nobody typed it', async () => {
  const {edit, changes} = withItem({kind: 'audio', caption: null})
  await changes.addCaption(message, {body: '2 *times* 3'})
  expect(edit).toHaveBeenCalledExactlyOnceWith({room_id: '!r:x', event_id: '$x', body: '2 *times* 3', media_caption: true})
})
