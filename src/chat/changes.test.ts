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
