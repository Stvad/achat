import {act, useRef} from 'react'
import {createRoot} from 'react-dom/client'
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {Message} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {useOpening, WAKE_MS} from './opening'
import {TOP_GAP_PX} from './steadyScroll'

// Somebody was at the end of a thread when the device fell asleep, and looks at it again, without touching anything. However what they missed comes, the
// line ends above the first of it, and the view goes there. It never goes to a later one first.

let messages: Message[] = []
let whole: PromiseWithResolvers<boolean> | null = null
let answerMs = 0
const chat = {
  messages: () => messages,
  reading: {
    missed: () => whole && whole.promise,
    /** By what's here when it answers. */
    firstUnread: () => new Promise(resolve => setTimeout(() => resolve(messages[1]?.eventId ?? null), answerMs)),
  },
  history: {isHeldUp: () => false, isBehind: () => whole !== null, hasOlder: () => false},
}
vi.mock('./context', () => ({useChat: () => chat, useChatData: (read: (from: typeof chat) => unknown) => read(chat)}))

const listOf = (...ids: number[]) => ids.map(id => ({eventId: `$${id}`, mine: false}) as Message)
const ms = (max: number) => fc.integer({min: 0, max})

fuzz('goes to the first message that was missed in a thread, however they come after a sleep', 200, fc.asyncProperty(ms(2 * WAKE_MS), ms(3 * WAKE_MS), ms(500), fc.boolean(), async (newestAfter, restAfter, answers, isFirstHere) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  ;[messages, whole, answerMs] = [listOf(0), null, answers]
  const atBottom = {current: true}
  let [stopped, above] = [false, 500]
  let line: string | null = null
  const wentTo: (string | null)[] = []
  const goTo = () => {
    wentTo.push(line)
    ;[atBottom.current, stopped, above] = [false, false, -TOP_GAP_PX]
  }
  const goOn = () => { stopped = false }
  const [isStopped, isSentTo] = [() => stopped, () => false]
  const Thread = ({isAway}: {isAway: boolean}) => {
    const scroller = useRef<HTMLDivElement>(null)
    ;({line} = useOpening('!r', scroller, messages, {goTo, goToBottom: goOn, goOn, atBottom, isStopped, isSentTo}, {jumping: false, failed: false, isAway, isUnattended: isAway}))
    return <div ref={scroller}>{line && <p className="unread-line" />}</div>
  }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.className === 'unread-line' ? new DOMRect(0, -above, 300, 30) : new DOMRect(0, 0, 300, 600)
  })
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const draw = (isAway = false) => act(async () => root.render(<Thread isAway={isAway} />))
  /** In small steps, because React draws only after each of them. */
  const pass = async (time: number) => { for (let left = time; left >= 0; left -= 50) await act(() => vi.advanceTimersByTimeAsync(Math.min(left, 50))) }
  try {
    await draw()
    await pass(answers)
    await draw(true)
    stopped = true // as the view does by itself
    if (isFirstHere) messages = listOf(0, 1)
    await draw()
    await pass(newestAfter)
    ;[messages, whole] = [listOf(0, ...(isFirstHere ? [1] : []), 3, 4), Promise.withResolvers()]
    await draw()
    await pass(restAfter)
    const {resolve} = whole
    ;[messages, whole] = [listOf(0, 1, 2, 3, 4), null]
    await draw()
    await act(async () => resolve(true))
    await draw()
    await pass(WAKE_MS + 1000)
    expect(line).toBe('$1')
    expect(new Set(wentTo)).toEqual(new Set(['$1']))
  } finally {
    await act(async () => root.unmount())
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))
