import fc from 'fast-check'
import {expect, it, onTestFinished, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {createAnswers, fuzz} from '@/fuzz.testing'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'

// One message, edited here again and again, and on another device too, while its edits wait to be sent. The room shows it and so
// does its thread, but nobody has to look. The engine shows the first edit that waits here, or else what the server has.

const ROOM = '!r:x'
const step = fc.record({
  act: fc.constantFrom('edit' as const, 'edit' as const, 'edit' as const, 'handOver' as const, 'handOver' as const, 'send' as const, 'send' as const, 'elsewhere' as const, 'openThread' as const, 'later' as const),
  /** Whether the engine, or the server, takes it. */
  ok: fc.integer({min: 0, max: 4}).map(n => n > 0),
  /** People go back to what a message said before. */
  text: fc.constantFrom('0', '1', '2', null),
  /** Whether anybody looks after that. */
  looks: fc.boolean(),
})

fuzz('shows what was typed last here as long as that waits, and else what the server has', 300, fc.asyncProperty(
  fc.array(step, {maxLength: 25}), fc.boolean(), async (steps, isCaption) => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {later, answer, answerAll, isOpen} = createAnswers()
    const settle = async () => {
      await new Promise<void>(resolve => { setImmediate(resolve) })
      await vi.advanceTimersByTimeAsync(0)
    }
    const contentOf = (text: string) => (isCaption ? {kind: 'image', filename: 'a.jpg', caption: text, html: null, edited: true} : {kind: 'message', msgtype: 'text', body: text, html: text, edited: true, jumbo: null})
    let onServer = '0'
    const queue: string[] = []
    /** What the server refused, which the engine shows instead of all else until it's told not to. */
    let refused: string | null = null
    const engineSays = () => refused ?? queue[0] ?? onServer
    const own = (): TimelineItemView => item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: contentOf(engineSays())})
    const lists = new Set<number>()
    const say = () => lists.forEach(subscription => emit({type: 'timeline_diff', subscription, diffs: [{op: 'set', index: 0, value: own()}]}))
    const {engine, emit, answerEdit} = fakeEngine({
      account: {setReadReceipts: async () => null}, members: {list: async () => []},
      messages: {
        edit: ({body}: {body: string}) => later(() => {
          queue.push(body)
          say()
          return null
        }),
        cancelSend: async ({transaction_id: id}: {transaction_id: string}) => {
          expect(id).toBe(refused)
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
    /** Refused ones, unless something newer was typed by then. */
    const givenBack: string[] = []
    const back: string[] = []
    chat.changes.onRefused(({message, text, isCaption: isFile}) => {
      expect([message.eventId, isFile]).toEqual(['$x', isCaption])
      back.push(text.body)
    })
    const send = async (ok: boolean) => {
      const text = queue.shift()
      if (text === undefined) return
      const edit = mine.shift()
      if (ok) onServer = text
      else {
        refused = text
        if (!mine.length) givenBack.push(edit!.typed)
      }
      say()
      answerEdit({roomId: ROOM, messageId: '$x', transactionId: text, accepted: ok})
      await vi.advanceTimersByTimeAsync(1000)
    }
    for (const [nr, {act, ok, text, looks}] of steps.entries()) {
      const typed = text ?? `new ${nr}`
      if (act === 'edit') {
        const edit = {typed}
        mine.push(edit)
        chat.changes[isCaption ? 'setCaption' : 'edit'](message, {body: typed}).catch(() => void mine.splice(mine.indexOf(edit), 1))
      } else if (act === 'handOver') answer(0, ok)
      else if (act === 'send') await send(ok)
      else if (act === 'elsewhere') {
        onServer = typed
        say()
      } else if (act === 'openThread') thread.messages(ROOM)
      else if (!isOpen()) await vi.advanceTimersByTimeAsync(60_000)
      await settle()
      if (looks) look()
    }
    await answerAll(settle)
    while (queue.length) await send(true)
    await settle()
    look()
    expect(textIn(chat)).toBe(onServer)
    expect(back).toEqual(givenBack)
    chat.dispose()
    vi.useRealTimers()
  }))

const tick = () => new Promise<void>(resolve => { setImmediate(resolve) })
const own = (text: string, over: object = {}) => item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'message', msgtype: 'text', body: text, html: text, edited: true, jumbo: null, ...over}})
const setUp = async (edit: () => Promise<null> = async () => null) => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  onTestFinished(() => void vi.useRealTimers())
  const cancelSend = vi.fn(async () => true)
  const reply = item('9', {in_reply_to: {event_id: '$x'}, thread_root: '$x'})
  const {engine, emit, answerEdit} = fakeEngine({
    account: {setReadReceipts: async () => null}, members: {list: async () => []}, messages: {edit, cancelSend},
    timeline: {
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
    server: (accepted: boolean, messageId = '$x') => answerEdit({roomId: ROOM, messageId, transactionId: 't', accepted}),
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
  server(true)
  expect(first().body).toBe('B')
  set(0, own('B', {jumbo: 1}))
  await vi.advanceTimersByTimeAsync(1000)
  expect(first().content.jumbo, 'as the engine says it').toBe(1)
})

it('ends if the server refuses it, once the engine has let go of it, and doesn’t mind answers about other edits', async () => {
  const {first, change, server, cancelSend, chat} = await setUp()
  const refused = vi.fn()
  chat.changes.onRefused(refused)
  server(false) // about one from before achat was started
  await change('B')
  server(false, '$other')
  expect(first().body).toBe('B')
  expect(cancelSend).not.toHaveBeenCalled()
  let letGo = () => {}
  cancelSend.mockReturnValueOnce(new Promise((_, reject) => { letGo = () => reject(new Error('too late')) }))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  server(false)
  await tick()
  expect(cancelSend).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 't'})
  expect([first().body, refused.mock.calls.length], 'or the words before would show in between').toEqual(['B', 0])
  letGo()
  await tick()
  expect(first().body).toBe('A')
  expect(warn).toHaveBeenCalled()
  expect(refused).toHaveBeenCalledExactlyOnceWith({message: expect.objectContaining({eventId: '$x'}) as unknown, text: {body: 'B'}, isCaption: false})
})

it('ends if the engine never takes it', async () => {
  const {first, change} = await setUp(() => new Promise(() => {}))
  void change('B')
  expect(first().body).toBe('B')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(first().body).toBe('A')
})

it('counts two answers that come at once as two', async () => {
  const {first, change, server} = await setUp()
  await change('B')
  await change('C')
  server(true)
  server(true)
  await vi.advanceTimersByTimeAsync(1000)
  expect(first().body, 'the engine’s word').toBe('A')
})

it('gives back only the newest of two that are refused at once', async () => {
  const {chat, first, change, server} = await setUp()
  const refused = vi.fn()
  chat.changes.onRefused(refused)
  await change('B')
  await change('C')
  server(false)
  server(false)
  await tick()
  expect(first().body).toBe('A')
  expect(refused.mock.calls).toEqual([[expect.objectContaining({text: {body: 'C'}})]])
})

it('doesn’t put words into a deleted message', async () => {
  const {first, change, set} = await setUp()
  await change('B')
  set(1, item('2', {thread_root: '$x'})) // so it shows that something was there
  set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'redacted'}}))
  expect(first()).toMatchObject({kind: 'deleted', body: '', edited: false, content: {kind: 'redacted'}})
  expect(first().content).not.toHaveProperty('body')
})
