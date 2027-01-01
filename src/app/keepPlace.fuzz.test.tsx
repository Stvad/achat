import {act, useLayoutEffect, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {LATE_MS, useKeepPlace} from './keepPlace'
import {LANDING_MS, PATIENCE_MS} from './opening'
import type {Place} from './steadyScroll'
import {RETRY_MS} from './tryAgain'

// In whatever order things happen: it goes back to the place that was lost last, once, unless the person went on
// from the newest messages. Nobody waits for those longer than they should. When it can't be loaded, it looks again.

let isHeldUp: boolean
let searches: {id: string; answer: PromiseWithResolvers<string>}[]
const loadBackTo = (_: string, eventId: string) => {
  const answer = Promise.withResolvers<string>()
  searches.push({id: eventId.slice(1), answer})
  return answer.promise
}
const messages: never[] = []
const chat = {messages: () => messages, history: {loadBackTo, isHeldUp: () => isHeldUp}}
vi.mock('./context', () => ({useChat: () => chat, useChatData: (read: (from: typeof chat) => unknown) => read(chat)}))

const step = fc.oneof(
  fc.record({act: fc.constant('wait' as const), ms: fc.constantFrom(PATIENCE_MS / 2, PATIENCE_MS - 500, PATIENCE_MS)}),
  fc.record({act: fc.constantFrom('find' as const, 'find' as const, 'miss' as const), ago: fc.nat(2)}),
  fc.record({act: fc.constantFrom('lose' as const, 'draw' as const, 'connect' as const)}),
  fc.record({act: fc.constant('goElsewhere' as const), and: fc.constantFrom('draw', 'find', 'refuse')}),
  fc.record({act: fc.constantFrom('letGo', 'letGo', 'send', 'move', 'move', 'startOver', 'refuse', 'letIn', 'touch', 'touch', 'jump', 'land')}),
)

type Step = typeof step extends fc.Arbitrary<infer One> ? One : never
const [failed, waited]: Step[] = [{act: 'miss', ago: 0}, {act: 'wait', ms: PATIENCE_MS}]
/** The connection goes while it looks, which chance alone hardly ever brings about. */
const breaksOff = fc.constantFrom<Step[]>([{act: 'lose'}, failed, {act: 'connect'}], [{act: 'lose'}, failed, waited, waited], [failed, {act: 'connect'}])
const steps = fc.array(fc.oneof({arbitrary: step.map(one => [one]), weight: 6}, {arbitrary: breaksOff, weight: 1}), {minLength: 6, maxLength: 20}).map(parts => parts.flat())

/** The place to go back to. */
interface Owed {
  id: string
  top: number
  since: number
  answer: 'none' | 'found' | 'gone'
  /** Being found in time counts, though it's still to be drawn. When it's gone, it's looked for again a while after that. */
  answeredAt: number
  /** Whether the newest messages are held back for it. `since` is when that began, or when they were shown. */
  isWaiting: boolean
  touched: boolean
}

fuzz('goes back to the last place, and only while nobody went on', 400, fc.asyncProperty(fc.boolean(), steps, async (refusesAtFirst, steps) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  isHeldUp = refusesAtFirst
  searches = []
  const atBottom = {current: false}
  let owed: Owed | null = null
  /** Nothing is drawn before that. */
  let heldUntil = 0
  let [places, drawn, jumping, gaveUp, shouldGiveUp] = [0, true, false, 0, 0]
  /** How often the view has gone to what was missed, just before this hears of the same drawing. */
  let elsewhere = 0
  let went: unknown[] = []
  let drawnBackTo: string[] = []
  let lost: Place | null = null
  /** True at once, while `lost` takes until the next drawing. */
  let isLost = false
  let setLost!: (place: Place | null) => void
  let stay!: () => void
  const goTo = (row: HTMLElement, top: unknown) => {
    went.push([row.dataset.id, top])
    atBottom.current = false
    setLost(null)
  }
  const goToBottom = () => {
    atBottom.current = true
    setLost(null)
  }
  const drawBackTo = (eventId: string) => void drawnBackTo.push(eventId.slice(1))
  const doubt = () => {
    gaveUp++
    return false
  }
  const Room = ({places, drawn, jumping, elsewhere}: {places: number; drawn: boolean; jumping: boolean; elsewhere: number}) => {
    const scroller = useRef<HTMLDivElement>(null)
    const [place, setPlace] = useState<Place | null>(null)
    lost = place
    setLost = place => {
      isLost = place !== null
      setPlace(place)
    }
    useLayoutEffect(() => {
      if (!elsewhere) return
      atBottom.current = false
      setLost(null)
    }, [elsewhere])
    const [late, setLate] = useState<Place | null>(null)
    stay = useKeepPlace('!r', scroller, [], {lost: place, isLost: () => isLost, isStopped: () => false, atBottom, goTo, goToBottom, goOn: () => {}}, {late, setLate, drawBackTo, doubt, jumping})
    return <div ref={scroller}>{drawn && Array.from({length: places}, (_, i) => <p key={i} className="message" data-id={`${i + 1}`} data-event={`$${i + 1}`} />)}</div>
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const show = () => root.render(<Room places={places} drawn={drawn} jumping={jumping} elsewhere={elsewhere} />)
  /** What follows by itself from what has happened. */
  const follow = (wasAtBottom: boolean): unknown[] => {
    if (!owed) return []
    const {id, top, answer, answeredAt, isWaiting, touched, since} = owed
    const now = Date.now()
    const until = Math.max(since + PATIENCE_MS, answer === 'found' ? Math.max(answeredAt, heldUntil) + LANDING_MS : 0)
    if (!isWaiting && now - since >= LATE_MS) owed = null
    else if (!isWaiting && answer === 'gone' && now - answeredAt >= RETRY_MS) owed.answer = 'none'
    else if (answer === 'found' && drawn) {
      owed = null
      return isWaiting || wasAtBottom ? [[id, top]] : []
    }
    if (isWaiting && (answer === 'gone' || isHeldUp || now >= until)) {
      shouldGiveUp++
      owed = touched ? null : {...owed!, isWaiting: false, since: now}
    }
    if (owed && !owed.isWaiting && jumping) owed = null
    return []
  }
  try {
    await act(async () => show())
    for (const now of steps) {
      if (now.act === 'move') atBottom.current = false
      const wasAtBottom = atBottom.current && now.act !== 'goElsewhere'
      if (now.act === 'wait') await act(() => vi.advanceTimersByTimeAsync(now.ms))
      else if (now.act === 'find' || now.act === 'miss') {
        const search = searches.at(-1 - now.ago)
        if (!search) continue
        const counts = owed?.id === search.id && owed.answer === 'none' && !searches.slice(searches.indexOf(search) + 1).some(({id}) => id === search.id)
        if (counts) [owed!.answer, owed!.answeredAt] = [now.act === 'find' ? 'found' : 'gone', Date.now()]
        await act(async () => {
          if (now.act === 'find') search.answer.resolve(search.id)
          else search.answer.reject(new Error('gone'))
        })
        expect(drawnBackTo, 'what it draws').toEqual(counts && now.act === 'find' ? [search.id] : [])
        drawnBackTo = []
      } else if (now.act === 'lose') {
        if (lost) continue // the first counts until it's let go
        atBottom.current = false
        places++
        owed = {id: `${places}`, top: places * 10, since: Date.now(), answer: 'none', answeredAt: -Infinity, isWaiting: true, touched: false}
        const place = {eventId: `$${places}`, top: owed.top}
        await act(async () => {
          setLost(place)
          show()
        })
      } else if (now.act === 'connect') {
        if (owed?.answer === 'gone') owed.answer = 'none'
        await act(async () => void dispatchEvent(new Event('online')))
      } else if (now.act === 'touch') {
        heldUntil = Date.now() + 1000 // nobody lets go here
        if (owed?.isWaiting) owed.touched = true
        else owed = null
        await act(async () => void dispatchEvent(new Event('pointerdown')))
      } else if (now.act === 'send') {
        owed = null
        atBottom.current = true
        await act(async () => {
          stay()
          setLost(null)
        })
      } else if (now.act === 'land' || now.act === 'letGo') {
        // It has gone to the message, or let go of the place.
        if (now.act === 'land' ? !jumping : !lost) continue
        if (now.act === 'land') jumping = false
        owed = null
        atBottom.current = now.act === 'letGo'
        await act(async () => {
          setLost(null)
          show()
        })
      } else if (now.act === 'goElsewhere') {
        elsewhere++
        if (now.and === 'draw') drawn = true
        if (now.and === 'refuse') isHeldUp = true
        if (now.and === 'find' && owed?.answer === 'none') [owed.answer, owed.answeredAt] = ['found', Date.now()]
        if (owed?.isWaiting) owed = null
        await act(async () => {
          if (now.and === 'find') searches.at(-1)?.answer.resolve(searches.at(-1)!.id)
          show()
        })
        drawnBackTo = []
      } else {
        if (now.act === 'jump') jumping = true
        else if (now.act === 'refuse' || now.act === 'letIn') isHeldUp = now.act === 'refuse'
        else if (now.act !== 'move') drawn = now.act === 'draw'
        await act(async () => show())
      }
      expect(went, `where it went after ${now.act}`).toEqual(follow(wasAtBottom))
      went = []
      expect(lost !== null, `whether the newest are held back after ${now.act}`).toBe(owed?.isWaiting ?? false)
      expect(gaveUp, `how often it gave up waiting after ${now.act}`).toBe(shouldGiveUp)
    }
  } finally {
    dispatchEvent(new Event('pointercancel')) // or the next one would begin with a finger down
    await act(async () => root.unmount())
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
}))
