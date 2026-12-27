import {act, useRef} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {useKeepPlace} from './keepPlace'
import {PATIENCE_MS} from './opening'
import type {Place} from './steadyScroll'

let search: PromiseWithResolvers<string>
let isHeldUp: boolean
const loadBackTo = vi.fn(() => search.promise)
const chat = {history: {loadBackTo: () => loadBackTo(), isHeldUp: () => isHeldUp}}
vi.mock('./context', () => ({useChat: () => chat, useChatData: (read: (from: typeof chat) => unknown) => read(chat)}))

const [goTo, drawBackTo, doubt] = [vi.fn(), vi.fn(), vi.fn()]
let lost: Place | null
let root: Root
const letGo = () => { lost = null }
const Room = ({drawn = true, jumping = false}) => {
  const scroller = useRef<HTMLDivElement>(null)
  useKeepPlace('!r', scroller, [], {lost, goTo, letGo}, {drawBackTo, doubt, jumping})
  return <div ref={scroller}>{drawn && <p data-id="7" />}</div>
}
const draw = (props: Parameters<typeof Room>[0] = {}) => act(async () => root.render(<Room {...props} />))
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const find = () => act(async () => search.resolve('7'))
const isBack = () => {
  expect(goTo).toHaveBeenCalledOnce()
  expect(goTo).toHaveBeenCalledWith(document.querySelector('[data-id="7"]'), 120)
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  vi.clearAllMocks()
  isHeldUp = false
  search = Promise.withResolvers()
  lost = {eventId: '$7', top: 120}
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('goes back once the place is found, and drawn', async () => {
  await draw({drawn: false})
  await find()
  expect(drawBackTo).toHaveBeenCalledWith('7')
  expect(goTo).not.toHaveBeenCalled()
  await draw()
  isBack()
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

it('doesn’t wait when the server refuses', async () => {
  isHeldUp = true
  await draw()
  expect(lost).toBeNull()
  await find()
  isBack()
})

it.each(['pointerdown', 'wheel', 'keydown'])('leaves somebody alone who has done anything by then: %s', async type => {
  await draw()
  await pass(PATIENCE_MS)
  await act(async () => void document.body.dispatchEvent(new Event(type, {bubbles: true})))
  await find()
  expect(goTo).not.toHaveBeenCalled()
  expect(drawBackTo).not.toHaveBeenCalled()
})

it('leaves somebody alone who goes to another message', async () => {
  await draw()
  await pass(PATIENCE_MS)
  await draw({jumping: true})
  await draw()
  await find()
  expect(goTo).not.toHaveBeenCalled()
})

it('gives up when the message is gone', async () => {
  await draw()
  await act(async () => search.reject(new Error('gone')))
  expect(lost).toBeNull()
  expect(doubt).toHaveBeenCalledOnce()
})
