import fc from 'fast-check'
import {expect, vi} from 'vitest'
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
    const edits: (string | null)[] = []
    const open: Promise<void>[] = []
    for (const [nr, {act, ok}] of steps.entries()) {
      const typed = String(nr + 1)
      if (act === 'edit') {
        edits.push(typed)
        open.push(chat.changes[isCaption ? 'setCaption' : 'edit'](chat.messages(ROOM)[0], {body: typed}).catch(() => void edits.splice(edits.indexOf(typed), 1)))
        expect(text(), 'at once').toBe(typed)
      } else if (act === 'handOver') answer(0, ok)
      else if (act === 'send') {
        waiting.shift()
        if (waiting.length) say(waiting[0])
      } else if (!waiting.length) {
        edits.push(null)
        say(ok ? `elsewhere ${typed}` : '0') // back to what it was at first
      }
      await settle()
      const last = edits.at(-1)
      // One from here that still waits gets there after the one from elsewhere.
      const isWaiting = isOpen() || waiting.length > 1
      if (last === null && isWaiting) expect([engineSays, edits.findLast(edit => edit !== null)]).toContain(text())
      else expect(text()).toBe(last ?? engineSays)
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
