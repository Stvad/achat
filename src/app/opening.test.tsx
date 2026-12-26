import {act, useRef} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {LANDING_MS, PATIENCE_MS, useOpening} from './opening'

let search: PromiseWithResolvers<string | null>
let [isHeldUp, isBehind]: boolean[] = []
const chat = {reading: {firstUnread: () => search.promise}, history: {isHeldUp: () => isHeldUp, isBehind: () => isBehind}}
vi.mock('./context', () => ({useChat: () => chat, useChatData: (read: (from: typeof chat) => unknown) => read(chat)}))

const [goTo, atBottom] = [vi.fn(), {current: true}]
let root: Root
let opening: ReturnType<typeof useOpening>
/** Every `showing` that was drawn, to see that a conversation never vanishes. */
let shown: boolean[]
const Room = ({drawn = true, jumping = false, failed = false}) => {
  const scroller = useRef<HTMLDivElement>(null)
  opening = useOpening('!r', scroller, drawn, {goTo, atBottom}, {jumping, failed})
  shown.push(opening.showing)
  return <><div ref={scroller}>{drawn && opening.unreadFrom && <p className="unread-line" />}</div><textarea /></>
}
const draw = (props: Parameters<typeof Room>[0] = {}) => act(async () => root.render(<Room {...props} />))
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const find = (id: string | null) => act(async () => search.resolve(id))
const isOpen = (sure: boolean, unreadFrom: string | null = null) => expect(opening).toMatchObject({showing: true, sure, unreadFrom})

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  goTo.mockClear()
  atBottom.current = true
  shown = []
  isHeldUp = isBehind = false
  search = Promise.withResolvers()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('waits for the first unread message and goes there', async () => {
  await draw()
  await pass(PATIENCE_MS - 1)
  expect(opening.showing).toBe(false)
  await find('$new')
  isOpen(true, '$new')
  expect(goTo).toHaveBeenCalledOnce()
  await pass(PATIENCE_MS)
  isOpen(true, '$new')
})

it('shows the end when that takes long, says nothing is read, and still goes there', async () => {
  await draw()
  await pass(PATIENCE_MS)
  isOpen(false)
  await find('$new')
  isOpen(true, '$new')
  expect(goTo).toHaveBeenCalledOnce()
  expect(shown.slice(shown.indexOf(true))).not.toContain(false)
})

it('shows the end at once when the server refuses, and still goes there', async () => {
  await draw()
  isHeldUp = true
  await draw()
  isOpen(false)
  await find('$new')
  isOpen(true, '$new')
  expect(goTo).toHaveBeenCalledOnce()
})

it.each(['pointerdown', 'wheel', 'keydown'])('stays for somebody who has done something, wherever that was: %s', async type => {
  await draw()
  await pass(PATIENCE_MS)
  await act(async () => void document.querySelector('textarea')!.dispatchEvent(new Event(type)))
  isOpen(false)
  await find('$new')
  isOpen(false, '$new')
  expect(goTo).not.toHaveBeenCalled()
})

it('stays when the view was moved without a touch', async () => {
  await draw()
  await pass(PATIENCE_MS)
  atBottom.current = false
  await find('$new')
  isOpen(false, '$new')
  expect(goTo).not.toHaveBeenCalled()
})

it('is sure once somebody has read at the end, and draws the line all the same', async () => {
  await draw()
  await act(async () => opening.vouch())
  await pass(PATIENCE_MS)
  isOpen(false) // what they did before there was anything to see says nothing
  await act(async () => opening.vouch())
  await find('$new')
  isOpen(true, '$new')
})

it('keeps showing the end while a message found late isn’t drawn, and doesn’t take it for read', async () => {
  await draw({drawn: false})
  await pass(PATIENCE_MS)
  await find('$new')
  isOpen(false, '$new')
  await pass(LANDING_MS)
  isOpen(false, '$new')
  await draw()
  expect(goTo).not.toHaveBeenCalled() // too late
})

it('shows the end when the message found was deleted just then, without taking it for read', async () => {
  await draw({drawn: false})
  await find('$new')
  expect(opening.showing).toBe(false)
  await pass(LANDING_MS)
  isOpen(false, '$new')
})

it('is sure when everything has been read, also when that’s known late', async () => {
  await draw()
  await pass(PATIENCE_MS)
  await find(null)
  isOpen(true)
})

it('isn’t sure when it can’t be found', async () => {
  await draw()
  await act(async () => search.reject(new Error('too far back')))
  isOpen(false)
})

it('draws no line for somebody who has answered or lost their place meanwhile', async () => {
  for (const end of ['clear', 'doubt'] as const) {
    search = Promise.withResolvers()
    await act(async () => root.render(<Room key={end} />))
    await pass(PATIENCE_MS)
    await act(async () => opening[end]())
    await find('$new')
    isOpen(end === 'clear')
  }
})

it('searches only when the message somebody asked for can’t be found', async () => {
  await draw({jumping: true})
  isOpen(true)
  await draw({failed: true})
  expect(opening.showing).toBe(false)
  await find('$new')
  isOpen(true, '$new')
  expect(goTo).toHaveBeenCalledOnce()
})

describe('while messages may be missing among those that are here', () => {
  const catchUp = async (behind: boolean) => {
    isBehind = behind
    await draw()
  }

  it('takes nothing for read, whatever somebody does, and then finds what’s new', async () => {
    isBehind = true
    await draw()
    await act(async () => search.reject(new Error('no connection')))
    isOpen(false)
    await act(async () => {
      dispatchEvent(new Event('pointerdown'))
      opening.vouch()
    })
    isOpen(false)
    search = Promise.withResolvers()
    await catchUp(false)
    isOpen(false)
    await find('$new')
    isOpen(false, '$new')
    expect(goTo).not.toHaveBeenCalled() // they've been doing something here
    await act(async () => opening.vouch())
    isOpen(true, '$new')
  })

  it('looks again too after somebody has written something', async () => {
    isBehind = true
    await draw()
    await act(async () => opening.clear())
    isOpen(false)
    await catchUp(false)
    await find('$new')
    isOpen(false, '$new')
  })

  it('stops only until it has caught up, in a conversation that was all read', async () => {
    await draw()
    await find(null)
    isOpen(true)
    await catchUp(true)
    isOpen(false)
    await catchUp(false)
    isOpen(true)
  })
})
