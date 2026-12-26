import {describe, expect, it, vi} from 'vitest'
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

describe('@room in an edit', () => {
  const told = {content: {'m.mentions': {room: true}}}
  const edited = async (before: string, after: string, {original = {content: {}} as object, isCaption = false} = {}) => {
    const edit = vi.fn<(params: object) => Promise<null>>(async () => null)
    const eventSource = vi.fn(async () => ({source: JSON.stringify(original)}))
    const content = isCaption ? {kind: 'image', caption: before} : {kind: 'message', body: before}
    const changes = createChanges({engine: {rpc: {messages: {edit}, timeline: {eventSource}}}, item: () => ({content})} as unknown as ChatCore)
    await (isCaption ? changes.setCaption : changes.edit)(message, {body: after})
    return (edit.mock.calls[0][0] as {mentions_room: boolean}).mentions_room
  }

  it('tells everyone when it’s new', async () => {
    expect(await edited('at 8', '@room at 8')).toBe(true)
    expect(await edited('`@room` at 8', '@room at 8')).toBe(true)
    expect(await edited('at 8', 'at 9')).toBe(false)
  })

  it('tells nobody again, whether an edit did it or nothing did', async () => {
    // The engine leaves out only whom the original told. It compares with that, not with the last edit.
    expect(await edited('@room teh', '@room the')).toBe(false)
    expect(await edited('@room teh', '@room the', {original: told}), 'and here it does, but keeps that it was said').toBe(true)
    expect(await edited('@room teh', '@room the', {original: {content: null}})).toBe(false)
  })

  it('is the same for the text of a photo', async () => {
    expect(await edited('at 8', '@room at 8', {isCaption: true})).toBe(true)
    expect(await edited('@room teh', '@room the', {isCaption: true})).toBe(false)
  })
})
