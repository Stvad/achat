import {act, useRef, useState} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {LATE_MS, useKeepPlace} from './keepPlace'
import {LANDING_MS, PATIENCE_MS} from './opening'
import type {Place} from './steadyScroll'
import {RETRY_MS} from './tryAgain'

let search: PromiseWithResolvers<string>
let isHeldUp: boolean
const loadBackTo = vi.fn(() => search.promise)
const messages: never[] = []
const chat = {messages: () => messages, history: {loadBackTo: () => loadBackTo(), isHeldUp: () => isHeldUp}}
vi.mock('./context', () => ({useChat: () => chat, useChatData: (read: (from: typeof chat) => unknown) => read(chat)}))

const [goTo, drawBackTo, doubt] = [vi.fn(), vi.fn(), vi.fn(() => wasAtEnd)]
let lost: Place | null
/** The view has gone elsewhere, and `lost` is from before that. */
let hasGone: boolean
let root: Root
let stay: () => void
/** Before the connection went. */
let wasAtEnd: boolean
const goOn = vi.fn()
const atBottom = {current: false}
const goToBottom = vi.fn(() => {
  lost = null
  atBottom.current = true
})
const Room = ({drawn = true, jumping = false}) => {
  const scroller = useRef<HTMLDivElement>(null)
  const [late, setLate] = useState<Place | null>(null)
  stay = useKeepPlace('!r', scroller, [], {lost, isLost: () => lost !== null && !hasGone, isStopped: () => wasAtEnd, atBottom, goTo, goToBottom, goOn}, {late, setLate, drawBackTo, doubt, jumping})
  return <div ref={scroller}>{drawn && <p className="message" data-id="7" data-event="$7" />}</div>
}
const draw = (props: Parameters<typeof Room>[0] = {}) => act(async () => root.render(<Room {...props} />))
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const find = () => act(async () => search.resolve('7'))
const touch = (type: string) => act(async () => void document.body.dispatchEvent(new Event(type, {bubbles: true})))
const isBack = () => {
  expect(goTo).toHaveBeenCalledOnce()
  expect(goTo).toHaveBeenCalledWith(document.querySelector('[data-id="7"]'), 120)
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  vi.clearAllMocks()
  isHeldUp = hasGone = wasAtEnd = false
  atBottom.current = false
  search = Promise.withResolvers()
  lost = {eventId: '$7', top: 120}
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await touch('pointercancel')
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('goes back once the place is found, and drawn', async () => {
  await draw({drawn: false})
  await find()
  expect(drawBackTo).toHaveBeenCalledWith('$7')
  expect(goTo).not.toHaveBeenCalled()
  await draw()
  isBack()
  expect(doubt).not.toHaveBeenCalled()
})

it('leaves the view where it has just gone, when the place is drawn at the same time', async () => {
  await draw({drawn: false})
  await find()
  hasGone = true
  await draw()
  expect(goTo).not.toHaveBeenCalled()
})

it('leaves the view where it has just gone, when the server refuses at the same time', async () => {
  await draw()
  hasGone = isHeldUp = true
  await draw()
  expect(goToBottom).not.toHaveBeenCalled()
  expect(doubt).not.toHaveBeenCalled()
})

it('shows something else when that takes long, says nothing is read, and still goes back', async () => {
  await draw()
  await pass(PATIENCE_MS - 1)
  expect(lost).not.toBeNull()
  await pass(1)
  expect(lost).toBeNull()
  expect(doubt).toHaveBeenCalledOnce()
  await find()
  await draw() // as when something new arrives
  isBack()
  expect(loadBackTo, 'the search went on').toHaveBeenCalledOnce()
})

it('waits for a place to be drawn that was found just in time, and not for ever', async () => {
  await draw({drawn: false})
  await pass(PATIENCE_MS - 1)
  await find()
  await pass(LANDING_MS - 1)
  expect(lost).not.toBeNull()
  await pass(1)
  expect(lost).toBeNull()
})

it('counts that time only once a press is over that keeps it from being drawn', async () => {
  await draw({drawn: false})
  await pass(PATIENCE_MS - 500)
  await touch('pointerdown')
  await find()
  await pass(900)
  await touch('pointercancel')
  await pass(LANDING_MS - 1)
  expect(lost).not.toBeNull()
  await pass(1)
  expect(lost).toBeNull()
})

it('waits no shorter for one that was found soon', async () => {
  await draw({drawn: false})
  await find()
  await pass(PATIENCE_MS - 1)
  expect(lost).not.toBeNull()
  await pass(1)
  expect(lost).toBeNull()
})

it('doesn’t wait when the server refuses', async () => {
  isHeldUp = true
  await draw()
  expect(lost).toBeNull()
  await find()
  isBack()
})

it.each(['pointerdown', 'wheel', 'keydown', 'input'])('leaves somebody alone who has done anything by then: %s', async type => {
  await draw()
  await pass(PATIENCE_MS)
  await touch(type)
  await find()
  expect(goTo).not.toHaveBeenCalled()
  expect(drawBackTo).not.toHaveBeenCalled()
})

it('goes back in time although somebody did something meanwhile, but not later', async () => {
  await draw()
  await touch('input')
  await find()
  isBack()

  lost = {eventId: '$7', top: 50}
  search = Promise.withResolvers()
  await draw()
  await touch('input')
  await pass(PATIENCE_MS)
  expect(lost).toBeNull()
  await find()
  expect(goTo).toHaveBeenCalledOnce()
})

it('leaves somebody alone who has sent something', async () => {
  await draw()
  await pass(PATIENCE_MS)
  await act(async () => stay())
  await find()
  expect(goTo).not.toHaveBeenCalled()
})

it.each([[LATE_MS - 1, 1], [LATE_MS, 0]])('leaves somebody alone who has had the newest messages for a while: %i ms', async (ms, times) => {
  await draw()
  await pass(PATIENCE_MS)
  await draw()
  await pass(ms)
  await find()
  expect(goTo).toHaveBeenCalledTimes(times)
})

it('leaves somebody alone who has moved without a touch', async () => {
  await draw()
  await pass(PATIENCE_MS)
  atBottom.current = false
  await find()
  expect(goTo).not.toHaveBeenCalled()
  atBottom.current = true
  await draw()
  expect(goTo).not.toHaveBeenCalled()
})

it.each([[0, PATIENCE_MS], [PATIENCE_MS, 0]])('leaves somebody alone who goes to another message, %i ms after the start', async (before, after) => {
  await draw()
  await pass(before)
  await draw({jumping: true})
  await pass(after)
  await draw()
  await find()
  expect(goTo).not.toHaveBeenCalled()
})

it('gives up when the message is gone', async () => {
  await draw()
  await act(async () => search.reject(new Error('gone')))
  expect(lost).toBeNull()
  expect(doubt).toHaveBeenCalledOnce()
  await pass(PATIENCE_MS)
  expect(goToBottom).toHaveBeenCalledOnce()
})

/** As when the connection goes. */
const fail = async () => {
  const failed = search
  search = Promise.withResolvers()
  await act(async () => failed.reject(new Error('There’s no connection to the server.')))
}
const getConnected = () => act(async () => void dispatchEvent(new Event('online')))

it.each([['a little later', () => pass(RETRY_MS)], ['as soon as there’s a connection', getConnected]])('looks again when that failed, %s, and still goes back', async (_, wait) => {
  await draw()
  await fail()
  expect(lost, 'the newest are shown meanwhile').toBeNull()
  expect(loadBackTo).toHaveBeenCalledOnce()
  await wait()
  expect(loadBackTo).toHaveBeenCalledTimes(2)
  await find()
  isBack()
})

it('looks again each time that fails, and no longer than somebody would want to be led back', async () => {
  await draw()
  await fail()
  await getConnected()
  await fail()
  await pass(RETRY_MS)
  expect(loadBackTo).toHaveBeenCalledTimes(3)
  await fail()
  await pass(LATE_MS)
  await getConnected()
  expect(loadBackTo).toHaveBeenCalledTimes(3)
})

it('doesn’t look any longer for somebody who was at the end, and goes on to what they missed', async () => {
  wasAtEnd = true
  await draw()
  await fail()
  await getConnected()
  expect(loadBackTo).toHaveBeenCalledOnce()
})

it('doesn’t look again for somebody who has done something', async () => {
  await draw()
  await fail()
  await touch('pointerdown')
  await getConnected()
  await pass(RETRY_MS)
  expect(loadBackTo).toHaveBeenCalledOnce()
})

it('changes nothing any more when that shows late', async () => {
  await draw()
  await pass(PATIENCE_MS)
  await act(async () => search.reject(new Error('gone')))
  expect(doubt).toHaveBeenCalledOnce()
  expect(goToBottom).toHaveBeenCalledOnce()
})

it('forgets a place when another one is lost', async () => {
  await draw()
  await pass(PATIENCE_MS)
  lost = {eventId: '$9', top: 50}
  search = Promise.withResolvers()
  await draw()
  lost = null // let go by something else
  await draw()
  await find()
  expect(goTo).not.toHaveBeenCalled()
})

it('stays with the first one when only the newest messages are lost, which were shown instead', async () => {
  await draw()
  await pass(PATIENCE_MS)
  ;[lost, wasAtEnd] = [{eventId: '$9', top: 50}, true]
  await draw()
  expect(lost).toBeNull()
  expect(loadBackTo).toHaveBeenCalledOnce()
  await find()
  isBack()
})

it('goes back to the second one also when the server refuses by then', async () => {
  await draw()
  await pass(PATIENCE_MS)
  isHeldUp = true
  lost = {eventId: '$7', top: 50}
  search = Promise.withResolvers()
  await draw()
  expect(lost).toBeNull()
  await find()
  expect(goTo).toHaveBeenCalledExactlyOnceWith(document.querySelector('[data-id="7"]'), 50)
})
