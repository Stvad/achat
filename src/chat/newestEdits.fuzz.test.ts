import fc from 'fast-check'
import {beforeEach, describe, expect, it, onTestFinished, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {createAnswers, fuzz} from '@/fuzz.testing'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'

// One message, edited here again and again, and on another device too, while its edits wait to be sent. The room shows it and so
// does its thread, but nobody has to look. The engine shows the first edit that waits here, or else what the server has.

const ROOM = '!r:x'
const step = fc.record({
  act: fc.constantFrom('edit' as const, 'edit' as const, 'edit' as const, 'handOver' as const, 'handOver' as const, 'send' as const, 'send' as const, 'breakOff' as const, 'elsewhere' as const, 'openThread' as const, 'later' as const),
  /** Whether the engine, or the server, takes it. */
  ok: fc.integer({min: 0, max: 4}).map(n => n > 0),
  /** People go back to what a message said before. */
  text: fc.constantFrom('0', '1', '2', null),
  /** Whether anybody looks after that. */
  looks: fc.boolean(),
})

fuzz('shows what was typed last here as long as that waits, and else what the server has', 300, fc.asyncProperty(
  fc.array(step, {maxLength: 25}), fc.boolean(), fc.boolean(), async (steps, isCaption, hasOneFromBefore) => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    localStorage.clear()
    const {later, answer, answerAll, isOpen} = createAnswers()
    const settle = async () => {
      await new Promise<void>(resolve => { setImmediate(resolve) })
      await vi.advanceTimersByTimeAsync(0)
    }
    const contentOf = (text: string) => (isCaption ? {kind: 'image', filename: 'a.jpg', caption: text, html: null, edited: true} : {kind: 'message', msgtype: 'text', body: text, html: text, edited: true, jumbo: null})
    let onServer = '0'
    /** The engine names each. One from before achat was started is on its way again by itself. */
    const queue: {text: string; id: string}[] = hasOneFromBefore ? [{text: 'before', id: 'before'}] : []
    let edited = 0
    /** What the server refused, which the engine shows instead of all else until it's told not to. */
    let refused: {text: string; id: string} | null = null
    const engineSays = () => refused?.text ?? queue[0]?.text ?? onServer
    const own = (): TimelineItemView => item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: contentOf(engineSays())})
    const lists = new Set<number>()
    const say = () => lists.forEach(subscription => emit({type: 'timeline_diff', subscription, diffs: [{op: 'set', index: 0, value: own()}]}))
    const {engine, emit, tellOfEdit} = fakeEngine({
      account: {setReadReceipts: async () => null}, members: {list: async () => []},
      messages: {
        edit: ({body}: {body: string}) => later(() => {
          queue.push({text: body, id: `edit ${++edited}`})
          say()
          return null
        }),
        cancelSend: async ({transaction_id: id}: {transaction_id: string}) => {
          expect(id).toBe(refused?.id)
          refused = null
          say()
          return true
        },
      },
      timeline: {
        subscribeRoomList: async () => ({subscription: 0}), unsubscribe: async () => null, listThreads: async () => ({roots: [], next_batch: null}),
        subscribe: async ({focus}: {focus?: object}) => {
          lists.add(focus ? 2 : 1)
          return {subscription: focus ? 2 : 1, items: [own()]}
        },
      },
    })
    const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
    const thread = chat.threads.in(ROOM, '$x')
    chat.messages(ROOM)
    await settle()
    const [message] = chat.messages(ROOM)
    const textIn = (list: typeof chat | typeof thread) => {
      const [{body, caption, content}] = list.messages(ROOM)
      expect(content[isCaption ? 'caption' : 'body'], 'both say the same').toBe(isCaption ? caption : body)
      return isCaption ? caption : body
    }
    const look = () => {
      const expected = mine.at(-1)?.typed ?? engineSays()
      for (const list of lists.has(2) ? [chat, thread] : [chat]) expect(textIn(list)).toBe(expected)
    }
    /** What was typed here, as long as the server hasn't answered. */
    const mine: {typed: string}[] = []
    /** The newest one, if that was refused, until a later one gets through. */
    let kept: string | null = null
    const tell = (fate: 'sending' | 'accepted' | 'refused') => tellOfEdit({roomId: ROOM, messageId: '$x', transactionId: queue[0].id, fate})
    const send = async (ok: boolean) => {
      if (!queue.length) return
      tell('sending')
      const [one] = queue
      const edit = one.id === 'before' ? null : mine.shift()!
      if (ok) onServer = one.text
      if (ok && edit) kept = null
      // Of one from before, nobody has the words but the engine, which goes on showing it. That's issue #361.
      else if (edit) {
        refused = one
        if (!mine.length) kept = edit.typed
      }
      say()
      tell(ok ? 'accepted' : 'refused')
      queue.shift()
      say()
      await vi.advanceTimersByTimeAsync(1000)
    }
    if (hasOneFromBefore) tell('sending')
    for (const [nr, {act, ok, text, looks}] of steps.entries()) {
      const typed = text ?? `new ${nr}`
      if (act === 'edit') {
        const edit = {typed}
        mine.push(edit)
        chat.changes[isCaption ? 'setCaption' : 'edit'](message, {body: typed}).catch(() => void mine.splice(mine.indexOf(edit), 1))
      } else if (act === 'handOver') answer(0, ok)
      else if (act === 'send') await send(ok)
      else if (act === 'breakOff') {
        if (queue.length) tell('sending') // and it's sent again later
      }
      else if (act === 'elsewhere') {
        onServer = typed
        say()
      } else if (act === 'openThread') thread.messages(ROOM)
      else if (!isOpen()) await vi.advanceTimersByTimeAsync(60_000)
      await settle()
      if (looks) look()
      expect(chat.outbox.failed(ROOM).map(({body}) => body)).toEqual(kept === null ? [] : [kept])
    }
    await answerAll(settle)
    while (queue.length) await send(true)
    await settle()
    look()
    expect(textIn(chat)).toBe(onServer)
    chat.dispose()
    vi.useRealTimers()
  }))

beforeEach(() => localStorage.clear())
const tick = () => new Promise<void>(resolve => { setImmediate(resolve) })
const own = (text: string, over: object = {}) => item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'message', msgtype: 'text', body: text, html: text, edited: true, jumbo: null, ...over}})
const setUp = async (edit: () => Promise<null> = async () => null) => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  onTestFinished(() => void vi.useRealTimers())
  const cancelSend = vi.fn(async () => true)
  const reply = item('9', {in_reply_to: {event_id: '$x'}, thread_root: '$x'})
  const {engine, emit, tellOfEdit} = fakeEngine({
    account: {setReadReceipts: async () => null}, members: {list: async () => []}, messages: {edit, cancelSend},
    timeline: {
      eventSource: () => new Promise(() => {}),
      subscribeRoomList: async () => ({subscription: 0}), unsubscribe: async () => null, listThreads: async () => ({roots: [], next_batch: null}),
      subscribe: async ({focus}: {focus?: object}) => (focus ? {subscription: 2, items: [reply]} : {subscription: 1, items: [own('A'), item('2')]}),
    },
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  onTestFinished(chat.dispose)
  const thread = chat.threads.in(ROOM, '$x')
  chat.messages(ROOM)
  thread.messages(ROOM)
  await tick()
  const set = (index: number, value: TimelineItemView) => emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index, value}]})
  return {
    chat, thread, set, cancelSend, first: () => chat.messages(ROOM)[0], change: (body: string) => chat.changes.edit(chat.messages(ROOM)[0], {body}),
    /** Each request for an edit has its own `id`, unless it's the same edit again. */
    server: (id: string, ...fates: ('sending' | 'accepted' | 'refused')[]) => fates.forEach(fate => tellOfEdit({roomId: ROOM, messageId: '$x', transactionId: id, fate})),
  }
}

it('looks as it will once it’s sent, and the same object stays as long as nothing about it changes', async () => {
  const {first, thread, set, change} = await setUp()
  await change('at **8**')
  expect(first()).toMatchObject({body: 'at **8**', edited: true, content: {html: 'at <strong>8</strong>'}})
  expect(thread.messages(ROOM)[0].replyTo?.text, 'a quote of it in a thread').toBe('at **8**')
  const before = first()
  set(1, item('2', {timestamp: 6}))
  expect(first()).toBe(before)
})

it('says for a moment longer what was typed, because the engine does so only after the server has it', async () => {
  const {first, change, server, set} = await setUp()
  await change('B')
  expect(first().isChanging, 'as long as others don’t have it').toBe(true)
  server('b', 'sending', 'accepted')
  expect(first()).toMatchObject({body: 'B', isChanging: false})
  set(0, own('B', {jumbo: 1}))
  await vi.advanceTimersByTimeAsync(1000)
  expect(first().content.jumbo, 'as the engine says it').toBe(1)
})

it('ends if the server refuses it, and keeps the words on the device before the engine lets go of them', async () => {
  const {first, change, server, cancelSend} = await setUp()
  await change('B')
  let letGo = () => {}
  cancelSend.mockImplementationOnce(() => {
    expect(JSON.stringify(localStorage)).toContain('\\"body\\":\\"B\\"')
    return new Promise((_, reject) => { letGo = () => reject(new Error('too late')) })
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  server('b', 'sending', 'refused')
  await tick()
  expect(cancelSend).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 'b'})
  letGo()
  await tick()
  expect(first().body).toBe('A')
  expect(warn).toHaveBeenCalled()
})

describe('a refused one', () => {
  const refuse = async (edit?: () => Promise<null>) => {
    const all = await setUp(edit)
    await all.change('at **8**')
    all.server('b', 'sending', 'refused')
    await tick()
    return {...all, failed: () => all.chat.outbox.failed(ROOM)}
  }

  it('is among what wasn’t sent, also after a restart, until someone gives it up', async () => {
    const {failed} = await refuse()
    expect(failed()).toMatchObject([{eventId: '$x', body: 'at **8**', status: 'failed', notSentBecause: 'The server refused it'}])
    const {chat} = await setUp()
    const [again] = chat.outbox.failed(ROOM)
    expect([again.body, chat.outbox.refusedText(again)?.body, chat.outbox.failed('!other:x')]).toEqual(['at **8**', 'at **8**', []])
    await chat.outbox.drop(again)
    expect(chat.outbox.failed(ROOM)).toEqual([])
    expect((await setUp()).chat.outbox.failed(ROOM)).toEqual([])
  })

  it('can be sent again as the same change, and stays if the engine doesn’t take that', async () => {
    const edit = vi.fn(async () => null)
    const {chat, failed, first} = await refuse(edit)
    edit.mockRejectedValueOnce(new Error('It’s closed.'))
    await expect(chat.outbox.retry(failed()[0])).rejects.toThrow('closed')
    expect(failed()).toHaveLength(1)
    await chat.outbox.retry(failed()[0])
    expect(edit).toHaveBeenLastCalledWith(expect.objectContaining({event_id: '$x', body: 'at **8**', formatted: expect.stringContaining('<strong>') as string}))
    expect([failed(), first().body]).toEqual([[], 'at **8**'])
  })

  it('copes with what another version of achat has kept', async () => {
    const good = {message: {id: '1', eventId: '$x', roomId: ROOM, senderId: '@me:x'}, body: 'B'}
    for (const [i, value] of [good, {...good, mentions: [{userId: 3}, null]}, null, 'x', {}, {...good, body: 3}, {...good, message: null}, {...good, message: {id: '1', roomId: ROOM}}].entries()) localStorage.setItem(`achat.draft @me:x refused $${i}`, JSON.stringify(value))
    const {chat} = await setUp()
    expect(chat.outbox.failed(ROOM).map(({body}) => body)).toEqual(['B', 'B'])
  })
})

it('doesn’t take news of another edit for its own', async () => {
  const {first, change, server, cancelSend} = await setUp()
  server('from before', 'sending')
  await change('B')
  server('from before', 'sending', 'refused')
  expect([first().body, cancelSend.mock.calls.length]).toEqual(['B', 0])
  await change('C')
  server('b', 'sending', 'sending', 'accepted', 'accepted')
  await vi.advanceTimersByTimeAsync(1000)
  expect(first()).toMatchObject({body: 'C', isChanging: true})
  server('c', 'sending', 'refused')
  await tick()
  expect(first().body).toBe('A')
})

it('ends if the engine never takes it', async () => {
  const {first, change} = await setUp(() => new Promise(() => {}))
  void change('B')
  expect(first().body).toBe('B')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(first()).toMatchObject({body: 'A', isChanging: false})
})

it('still knows an edit that was given up when it’s sent after all', async () => {
  let take = () => {}
  const {first, change, server, cancelSend} = await setUp(vi.fn(async () => null).mockReturnValueOnce(new Promise(resolve => { take = () => resolve(null) })))
  void change('B')
  await vi.advanceTimersByTimeAsync(30_000)
  take()
  await tick()
  await change('C')
  server('b', 'sending', 'accepted')
  server('c', 'sending', 'refused')
  await tick()
  expect(cancelSend).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 'c'})
  expect(first().body).toBe('A')
})

it('counts two answers that come at once as two', async () => {
  const {first, change, server} = await setUp()
  await change('B')
  await change('C')
  server('b', 'sending', 'accepted')
  server('c', 'sending', 'accepted')
  await vi.advanceTimersByTimeAsync(1000)
  expect(first().body, 'the engine’s word').toBe('A')
})

it('isn’t what the engine sends while the edit still has something to look up', async () => {
  const {set, change, server, cancelSend} = await setUp()
  set(0, own('@room A'))
  void change('@room B') // whether everyone was told before
  await tick()
  server('from before', 'sending')
  await vi.advanceTimersByTimeAsync(4000)
  server('b', 'sending', 'refused')
  expect(cancelSend).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 'b'})
})

it('keeps only the newest of two that are refused at once', async () => {
  const {chat, first, change, server} = await setUp()
  await change('B')
  await change('C')
  server('b', 'sending', 'refused')
  server('c', 'sending', 'refused')
  await tick()
  expect(first().body).toBe('A')
  expect(chat.outbox.failed(ROOM).map(({body}) => body)).toEqual(['C'])
})

it('keeps nothing of a transcript, which can be made again', async () => {
  const {chat, set, server} = await setUp()
  set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'audio', filename: 'a.ogg', caption: null, html: null, edited: false}}))
  expect(await chat.changes.addCaption(chat.messages(ROOM)[0], {body: 'hello'})).toBe(true)
  server('b', 'sending', 'refused')
  await tick()
  expect(chat.outbox.failed(ROOM)).toEqual([])
})

it('doesn’t put words into a deleted message', async () => {
  const {first, change, set} = await setUp()
  await change('B')
  set(1, item('2', {thread_root: '$x'})) // so it shows that something was there
  set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'redacted'}}))
  expect(first()).toMatchObject({kind: 'deleted', body: '', edited: false, content: {kind: 'redacted'}})
  expect(first().content).not.toHaveProperty('body')
})
