import {act, useRef} from 'react'
import {createRoot} from 'react-dom/client'
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {LANDING_MS, PATIENCE_MS, useOpening} from './opening'

// In whatever order things happen: a conversation that's on screen stays there, nobody is taken away from what
// they're doing, and nothing counts as read without a reason.

let search: PromiseWithResolvers<string | null>
let missed: PromiseWithResolvers<boolean> | null = null
let [isHeldUp, isMissing]: boolean[] = []
let messages: object[] = []
const chat = {messages: () => messages, reading: {firstUnread: () => search.promise, missed: () => missed && missed.promise}, history: {isHeldUp: () => isHeldUp, isBehind: () => isMissing, hasOlder: () => false}}
vi.mock('./context', () => ({useChat: () => chat, useChatData: (read: (from: typeof chat) => unknown) => read(chat)}))

const step = fc.oneof(
  fc.record({act: fc.constant('wait' as const), ms: fc.constantFrom(300, LANDING_MS, PATIENCE_MS)}),
  {weight: 3, arbitrary: fc.record({act: fc.constantFrom('find', 'find', 'nothingNew', 'fail', 'draw', 'startOver', 'refuse', 'letIn', 'touch', 'read', 'move', 'clear', 'clear', 'doubt', 'arrive', 'arrive', 'arriveNothing', 'come', 'come', 'fallBehind')})},
)

fuzz('opens without hiding, pulling away or counting as read what it shouldn’t', 400, fc.asyncProperty(fc.boolean(), fc.boolean(), fc.boolean(), fc.array(step, {maxLength: 12}), async (isBehind, late, drawnAtFirst, steps) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  search = Promise.withResolvers()
  search.promise.catch(() => {})
  missed = isBehind ? Promise.withResolvers() : null
  let behind = isBehind
  isHeldUp = isMissing = false
  messages = []
  let timesBehind = isBehind ? 1 : 0
  const atBottom = {current: true}
  const [isStopped, isSentTo] = [() => false, () => false]
  let [drawn, wasShown, busy, went, answered, ended, reason] = [drawnAtFirst, false, false, 0, false, false, false]
  let opening!: ReturnType<typeof useOpening>
  const goTo = () => {
    expect(busy, 'somebody was doing something').toBe(false)
    expect(++went, 'it goes there once, and once more when something arrived').toBeLessThanOrEqual(1 + timesBehind)
    reason = true
  }
  const Room = ({drawn}: {drawn: boolean}) => {
    const scroller = useRef<HTMLDivElement>(null)
    opening = useOpening('!r', scroller, drawn, {goTo, goToBottom: () => {}, goOn: () => {}, atBottom, isStopped, isSentTo}, {jumping: false, failed: false})
    if (wasShown) expect(opening.showing, 'it was on screen').toBe(true)
    if (isMissing) expect(opening.sure, 'at once, or something is marked read in between').toBe(false)
    wasShown ||= opening.showing
    return <div ref={scroller}>{drawn && opening.line && <p className="unread-line" />}</div>
  }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.className === 'unread-line' ? new DOMRect(0, -500, 300, 30) : new DOMRect(0, 0, 300, 600)
  })
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const show = () => act(async () => root.render(<Room drawn={drawn} />))
  const answer = (settle: () => void) => act(async () => { if (!answered) settle(); answered = true })
  /** As long as something is missing, "everything is read" is about what's stored. */
  let [storedIsRead, failed] = [false, false]
  /** What was missing can be here before the word that this is all. */
  let hasCome = false
  /** How many there were when somebody last went to the end or sent something. */
  let vouchedFor: number | null = null
  const come = () => { messages = [...messages, {eventId: `$${messages.length}`, mine: false}] }
  const nothingNew = () => {
    if (behind) storedIsRead = true
    else reason ||= !ended
    search.resolve(null)
  }
  try {
    await show()
    if (late) await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS))
    for (const now of steps) {
      if (now.act === 'wait') await act(() => vi.advanceTimersByTimeAsync(now.ms))
      else if (now.act === 'find') await answer(() => search.resolve('$new'))
      else if (now.act === 'nothingNew') await answer(nothingNew)
      else if (now.act === 'fail') await answer(() => {
        search.reject(new Error('too far back'))
        failed = behind
      })
      else if (now.act === 'arrive' || now.act === 'arriveNothing') {
        if (!behind) continue
        behind = isMissing = false
        if (now.act === 'arriveNothing') reason ||= storedIsRead && !ended
        else {
          if (!hasCome) come()
          reason = vouchedFor === messages.length
          ended = false
        }
        hasCome = false
        if (now.act === 'arrive' || (!ended && (!answered || failed))) {
          // It searches again.
          search = Promise.withResolvers()
          search.promise.catch(() => {})
          answered = false
        }
        await act(async () => missed!.resolve(now.act === 'arrive'))
        if (vouchedFor === messages.length) expect(opening.sure, 'all of it was there').toBe(true)
      } else if (now.act === 'come') {
        if (!behind) continue
        come()
        hasCome = true
        await show()
      } else if (now.act === 'fallBehind') {
        if (behind) continue
        behind = isMissing = true
        timesBehind++
        ;[storedIsRead, failed] = [false, false]
        missed = Promise.withResolvers()
        if (atBottom.current) busy = false // as after being away: only what they do from now on keeps the view
        await show()
      } else if (now.act === 'draw' || now.act === 'startOver') {
        drawn = now.act === 'draw'
        await show()
      } else if (now.act === 'refuse' || now.act === 'letIn') {
        isHeldUp = now.act === 'refuse'
        await show()
      } else if (now.act === 'touch' || now.act === 'read') {
        busy ||= wasShown
        await act(async () => {
          dispatchEvent(new Event('pointerdown'))
          if (now.act === 'read') opening.vouch()
        })
        if (now.act === 'read' && wasShown) [reason, vouchedFor] = [true, messages.length]
      } else if (!wasShown) continue // the others need something on screen
      else if (now.act === 'move') {
        busy = true
        atBottom.current = false
      } else {
        ended = true
        reason = now.act === 'clear'
        vouchedFor = reason ? messages.length : null
        await act(async () => (now.act === 'clear' ? opening.clear(true) : opening.doubt()))
      }
      if (behind) expect(opening.sure, 'more may come').toBe(false)
      if (opening.sure) expect(reason, `after ${now.act}`).toBe(true)
      if (ended) expect(opening.unreadFrom).toBeNull()
    }
    await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS + LANDING_MS))
    expect(opening.showing, 'nobody waits for longer').toBe(true)
  } finally {
    dispatchEvent(new Event('pointercancel')) // or the next one would begin with a finger down
    await act(async () => root.unmount())
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))
