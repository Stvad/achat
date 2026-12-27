import {afterEach, describe, expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import {createChanges} from './changes'
import type {ChatCore} from './core'

const message = {id: '1', eventId: '$x', roomId: '!r:x', mine: true, status: 'sent', attachment: {}, kind: 'm.audio'} as Message
const unseen = {begin: () => ({handedOver: () => {}, taken: () => {}, tooLong: () => {}, failed: () => {}}), mayWrite: () => true, mayDeleteOthers: () => false}
const withItem = (content: object | null) => {
  const edit = vi.fn(async () => null)
  const core = {engine: {rpc: {messages: {edit}}}, item: () => content && ({content} as TimelineItemView)} as unknown as ChatCore
  return {edit, changes: createChanges(core, unseen)}
}

it.each([[true, 'redact'], [false, 'sendRedaction']] as const)('deletes at once also while nothing else goes out (may write: %s)', async (may, call) => {
  const messages = {redact: vi.fn(async () => null), sendRedaction: vi.fn(async () => '$y')}
  await createChanges({engine: {rpc: {messages}}} as unknown as ChatCore, {...unseen, mayWrite: () => may}).delete(message)
  expect(messages[call]).toHaveBeenCalledExactlyOnceWith({room_id: '!r:x', event_id: '$x'})
  expect(messages.redact.mock.calls.length + messages.sendRedaction.mock.calls.length).toBe(1)
})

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

it('doesn’t take the place of what was typed a moment before', async () => {
  const {edit, changes} = withItem({kind: 'audio', caption: null})
  const typed = changes.setCaption(message, {body: 'mine'})
  expect(await changes.addCaption(message, {body: 'hello'})).toBe(false)
  await typed
  expect(edit).toHaveBeenCalledOnce()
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
    const changes = createChanges({engine: {rpc: {messages: {edit}, timeline: {eventSource}}}, item: () => ({content})} as unknown as ChatCore, unseen)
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

describe('a deletion that the server refuses', () => {
  const start = ({redact = async () => {}, source = async () => '{"content":{"body":"x"}}'} = {}) => {
    const listeners = new Set<(messageId: string) => void>()
    const messages = {redact: vi.fn(redact)}
    const engine = {rpc: {messages, timeline: {eventSource: async () => ({source: await source()})}}, onDeletionRefused: (listener: (messageId: string) => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    }}
    const changes = createChanges({engine} as unknown as ChatCore, unseen)
    const refused = vi.fn()
    const end = changes.onDeleteRefused(refused)
    const refuse = async (messageId = '$x') => {
      listeners.forEach(listener => listener(messageId))
      await new Promise(resolve => setTimeout(resolve))
    }
    return {...messages, engine, changes, refused, refuse, end}
  }

  it('is told with its message, but not one of a reaction or the like', async () => {
    const {changes, redact, refused, refuse, end} = start()
    await changes.delete(message)
    expect(redact).toHaveBeenCalledExactlyOnceWith({room_id: '!r:x', event_id: '$x'})
    await refuse('$reaction')
    expect(refused).not.toHaveBeenCalled()
    await refuse()
    expect(refused).toHaveBeenCalledExactlyOnceWith(message)
    end()
    await refuse()
    expect(refused).toHaveBeenCalledOnce()
  })

  it('is told once if it was sent past what’s held back: by failing', async () => {
    const {engine, refused, refuse} = start()
    const sendRedaction = vi.fn(async () => { throw new Error('Not allowed') })
    Object.assign(engine.rpc.messages, {sendRedaction})
    const changes = createChanges({engine} as unknown as ChatCore, {...unseen, mayWrite: () => false})
    changes.onDeleteRefused(refused)
    await expect(changes.delete(message)).rejects.toThrow('Not allowed')
    await refuse()
    expect(refused).not.toHaveBeenCalled()
  })

  it('isn’t told if the message is deleted after all, by somebody else for example', async () => {
    const {changes, refused, refuse} = start({source: async () => '{"content":{},"unsigned":{"redacted_because":{"type":"m.room.redaction"}}}'})
    await changes.delete(message)
    await refuse()
    expect(refused).not.toHaveBeenCalled()
  })

  it.each([['can’t be looked up', async () => { throw new Error('offline') }], ['makes no sense', async () => 'null']])('is told if the message %s', async (_what, source) => {
    const {changes, refused, refuse} = start({source})
    await changes.delete(message)
    await refuse()
    expect(refused).toHaveBeenCalledOnce()
  })

  it('isn’t told again if deleting said so itself', async () => {
    const answer = Promise.withResolvers<void>()
    const {changes, refused, refuse} = start({redact: () => answer.promise})
    const deleted = changes.delete(message)
    await refuse()
    answer.reject(new Error('refused'))
    await expect(deleted).rejects.toThrow('refused')
    await refuse('$other')
    expect(refused).not.toHaveBeenCalled()
  })
})

describe('edits of one message, one right after the other', () => {
  const start = (body: string | null = 'at 8') => {
    const sent: {body: string; mentions_room?: boolean}[] = []
    const edit = vi.fn(async ({body, mentions_room}: {body: string; mentions_room?: boolean}) => {
      if (body === 'broken') throw new Error('offline')
      sent.push({body, mentions_room})
    })
    let answer = () => {}
    const eventSource = vi.fn(() => new Promise(resolve => { answer = () => resolve({source: '{}'}) }))
    const changes = createChanges({engine: {rpc: {messages: {edit}, timeline: {eventSource}}}, item: () => ({content: {kind: 'message', body}})} as unknown as ChatCore, unseen)
    return {changes, sent, edit, eventSource, answer: () => answer()}
  }

  it('leaves the last one, also when an earlier one has to look something up', async () => {
    const {changes, sent, eventSource, answer} = start('@room at 8')
    const [first, second] = [changes.edit(message, {body: '@room at 9'}), changes.edit(message, {body: 'at 10'})]
    const other = changes.edit({...message, eventId: '$other'}, {body: 'elsewhere'})
    await other
    expect(sent.map(({body}) => body), 'others don’t wait for it').toEqual(['elsewhere'])
    await vi.waitFor(() => expect(eventSource).toHaveBeenCalled())
    answer()
    await Promise.all([first, second])
    expect(sent.map(({body}) => body)).toEqual(['elsewhere', '@room at 9', 'at 10'])
  })

  it('tells everyone once, though the engine doesn’t know of the first yet', async () => {
    const {changes, sent, eventSource, answer} = start()
    await changes.edit(message, {body: '@room at 9'})
    const second = changes.edit(message, {body: '@room at 10'})
    await vi.waitFor(() => expect(eventSource).toHaveBeenCalled())
    answer()
    await second
    expect(sent.map(({mentions_room}) => mentions_room)).toEqual([true, false])
  })

  it('goes on after one that failed, as if that had never been', async () => {
    const {changes, sent} = start()
    const [first, second] = [changes.edit(message, {body: 'broken'}), changes.edit(message, {body: '@room at 9'})]
    await expect(first).rejects.toThrow('offline')
    await second
    expect(sent).toEqual([{body: '@room at 9', mentions_room: true}])
  })

  describe('when something never ends', () => {
    afterEach(() => void vi.useRealTimers())

    it('sends an edit without what it wanted to look up', async () => {
      vi.useFakeTimers()
      const {changes, sent} = start('@room at 8')
      void changes.edit(message, {body: '@room at 9'})
      void changes.edit(message, {body: 'at 10'})
      await vi.advanceTimersByTimeAsync(5000)
      expect(sent).toEqual([{body: '@room at 9', mentions_room: false}, {body: 'at 10', mentions_room: false}])
    })

    it('sends the next edit after a while', async () => {
      vi.useFakeTimers()
      const {changes, sent, edit} = start()
      edit.mockReturnValueOnce(new Promise(() => {}))
      void changes.edit(message, {body: 'at 9'})
      void changes.edit(message, {body: 'at 10'})
      await vi.advanceTimersByTimeAsync(20_000)
      expect(sent, 'a slow one may take its time').toEqual([])
      await vi.advanceTimersByTimeAsync(20_000)
      expect(sent.map(({body}) => body)).toEqual(['at 10'])
    })
  })
})
