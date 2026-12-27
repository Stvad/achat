import fc from 'fast-check'
import {expect, it, onTestFinished, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {createAnswers, fuzz} from '@/fuzz.testing'
import type {ChatApi} from './api'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'

// One message, edited here again and again, and now and then on another device, while its edits wait to be sent. The engine
// shows the first one that waits, and any other only once it's sent.

const ROOM = '!r:x'
const step = fc.record({
  act: fc.constantFrom('edit' as const, 'edit' as const, 'edit' as const, 'send' as const, 'send' as const, 'elsewhere' as const, 'handOver' as const, 'handOver' as const),
  /** Whether the engine takes an edit. */
  ok: fc.integer({min: 0, max: 4}).map(n => n > 0),
  /** People go back to what a message said before. */
  text: fc.constantFrom('0', '1', '2', null),
})

fuzz('shows what was typed last, until the engine says that or something newer', 300, fc.asyncProperty(
  fc.array(step, {maxLength: 25}), fc.boolean(), async (steps, isCaption) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {later, answer, answerAll, isOpen} = createAnswers()
    const settle = () => new Promise<void>(resolve => { setImmediate(resolve) })
    const contentOf = (text: string) => (isCaption ? {kind: 'image', filename: 'a.jpg', caption: text, html: null, edited: true} : {kind: 'message', msgtype: 'text', body: text, html: text, edited: true, jumbo: null})
    const shownAs = (text: string): TimelineItemView => item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: contentOf(text)})
    let engineSays = '0'
    const waiting: string[] = []
    const say = (text: string) => {
      engineSays = text
      emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index: 0, value: shownAs(text)}]})
    }
    const {engine, emit} = fakeEngine({
      account: {setReadReceipts: async () => null}, members: {list: async () => []},
      messages: {edit: ({body}: {body: string}) => later(() => {
        waiting.push(body)
        if (waiting.length === 1) say(body)
        return null
      })},
      timeline: {
        subscribeRoomList: async () => ({subscription: 0}), subscribe: async () => ({subscription: 1, items: [shownAs('0')]}), unsubscribe: async () => null,
        listThreads: async () => ({roots: [], next_batch: null}),
      },
    })
    const chat: ChatApi & {dispose(): void} = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
    chat.messages(ROOM)
    await settle()
    const text = () => {
      const [{body, caption, content}] = chat.messages(ROOM)
      expect(content[isCaption ? 'caption' : 'body'], 'both say the same').toBe(isCaption ? caption : body)
      return isCaption ? caption : body
    }
    /** What was typed here and not refused, in order, and null for each edit from elsewhere. */
    const edits: ({typed: string} | null)[] = []
    const open: Promise<void>[] = []
    for (const [nr, {act, ok, text: again}] of steps.entries()) {
      const typed = again ?? `new ${nr}`
      if (act === 'edit') {
        const edit = {typed}
        edits.push(edit)
        open.push(chat.changes[isCaption ? 'setCaption' : 'edit'](chat.messages(ROOM)[0], {body: typed}).catch(() => void edits.splice(edits.indexOf(edit), 1)))
        expect(text(), 'at once').toBe(typed)
      } else if (act === 'handOver') answer(0, ok)
      else if (act === 'send') {
        waiting.shift()
        if (waiting.length) say(waiting[0])
      } else if (!waiting.length && !isOpen()) { // in the moment before the engine takes one, the same words can't be told apart
        edits.push(null)
        say(typed)
      }
      await settle()
      expect(text()).toBe(edits.at(-1)?.typed ?? engineSays)
    }
    await answerAll(settle)
    await Promise.all(open)
    while (waiting.length > 1) {
      waiting.shift()
      say(waiting[0])
    }
    expect(text()).toBe(engineSays)
    chat.dispose()
  }))

const tick = () => new Promise<void>(resolve => { setImmediate(resolve) })
const own = (text: string, over: object = {}) => item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'message', msgtype: 'text', body: text, html: text, edited: true, jumbo: null, ...over}})
const setUp = async (edit: () => Promise<null> = async () => null) => {
  const reply = item('9', {in_reply_to: {event_id: '$x'}, thread_root: '$x'})
  const {engine, emit} = fakeEngine({
    account: {setReadReceipts: async () => null}, members: {list: async () => []}, messages: {edit},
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
  return {chat, thread, set, first: () => chat.messages(ROOM)[0], change: (body: string) => chat.changes.edit(chat.messages(ROOM)[0], {body})}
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

it('goes by the engine again once that says it, so an emoji is big', async () => {
  const {first, set, change} = await setUp()
  set(0, own('👍', {jumbo: 1}))
  await change('ok')
  expect(first().content.jumbo).toBeNull()
  set(0, own('ok'))
  expect(first().body).toBe('ok')
  await change('👍')
  set(0, own('👍', {jumbo: 1}))
  expect(first().content.jumbo).toBe(1)
})

it('gives way to an edit from another device, also if the one from here never gets through', async () => {
  const {first, set, change} = await setUp()
  await change('B')
  set(0, own('C'))
  expect(first().body).toBe('C')
  await change('D')
  expect(first().body).toBe('D')
})

it('doesn’t go on showing an edit that the engine never takes', async () => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  onTestFinished(() => void vi.useRealTimers())
  const {first, change} = await setUp(() => new Promise(() => {}))
  void change('B')
  expect(first().body).toBe('B')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(first().body).toBe('A')
})
