import {act, useRef} from 'react'
import {createRoot} from 'react-dom/client'
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {LANDING_MS, PATIENCE_MS, useOpening} from './opening'

// In whatever order things happen: a conversation that's on screen stays there, nobody is taken away from what
// they're doing, and nothing counts as read without a reason.

let search: PromiseWithResolvers<string | null>
let [isHeldUp, isBehind]: boolean[] = []
const chat = {reading: {firstUnread: () => search.promise}, history: {isHeldUp: () => isHeldUp, isBehind: () => isBehind}}
vi.mock('./context', () => ({useChat: () => chat, useChatData: (read: (from: typeof chat) => unknown) => read(chat)}))

const step = fc.oneof(
  fc.record({act: fc.constant('wait' as const), ms: fc.constantFrom(300, LANDING_MS, PATIENCE_MS)}),
  fc.record({act: fc.constantFrom('find', 'find', 'nothingNew', 'fail', 'draw', 'startOver', 'refuse', 'letIn', 'miss', 'miss', 'catchUp', 'touch', 'read', 'move', 'clear', 'doubt')}),
)

fuzz('opens without hiding, pulling away or counting as read what it shouldn’t', 100, fc.asyncProperty(fc.boolean(), fc.boolean(), fc.array(step, {maxLength: 12}), async (late, drawnAtFirst, steps) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  search = Promise.withResolvers()
  search.promise.catch(() => {})
  isHeldUp = isBehind = false
  const atBottom = {current: true}
  let [drawn, wasShown, busy, went, answered, ended, reason] = [drawnAtFirst, false, false, 0, false, false, false]
  let opening!: ReturnType<typeof useOpening>
  const goTo = () => {
    expect(busy, 'somebody was doing something').toBe(false)
    expect(++went, 'it goes there once').toBe(1)
    reason = true
  }
  const Room = ({drawn}: {drawn: boolean}) => {
    const scroller = useRef<HTMLDivElement>(null)
    opening = useOpening('!r', scroller, drawn, {goTo, atBottom}, {jumping: false, failed: false})
    if (wasShown) expect(opening.showing, 'it was on screen').toBe(true)
    wasShown ||= opening.showing
    return <div ref={scroller}>{drawn && opening.unreadFrom && <p className="unread-line" />}</div>
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const show = () => act(async () => root.render(<Room drawn={drawn} />))
  const answer = (settle: () => void) => act(async () => { if (!answered) settle(); answered = true })
  try {
    await show()
    if (late) await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS))
    for (const now of steps) {
      if (now.act === 'wait') await act(() => vi.advanceTimersByTimeAsync(now.ms))
      else if (now.act === 'find') await answer(() => search.resolve('$new'))
      else if (now.act === 'nothingNew') await answer(() => { reason ||= !ended; search.resolve(null) })
      else if (now.act === 'fail') await answer(() => search.reject(new Error('too far back')))
      else if (now.act === 'draw' || now.act === 'startOver') {
        drawn = now.act === 'draw'
        await show()
      } else if (now.act === 'refuse' || now.act === 'letIn') {
        isHeldUp = now.act === 'refuse'
        await show()
      } else if (now.act === 'miss' || now.act === 'catchUp') {
        isBehind = now.act === 'miss'
        await show()
      } else if (now.act === 'touch' || now.act === 'read') {
        busy ||= wasShown
        await act(async () => {
          dispatchEvent(new Event('pointerdown'))
          if (now.act === 'read') opening.vouch()
        })
        if (now.act === 'read') reason ||= wasShown && !isBehind
      } else if (!wasShown) continue // the others need something on screen
      else if (now.act === 'move') {
        busy = true
        atBottom.current = false
      } else {
        ended = true
        reason = now.act === 'clear' && !isBehind
        const {[now.act]: end} = opening
        await act(async () => end())
      }
      if (isBehind) expect(opening.sure, 'something may be missing').toBe(false)
      if (opening.sure) expect(reason, `after ${now.act}`).toBe(true)
      if (ended && !reason) expect(opening.unreadFrom).toBeNull()
    }
    await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS + LANDING_MS))
    expect(opening.showing, 'nobody waits for longer').toBe(true)
  } finally {
    await act(async () => root.unmount())
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
}))
