import {act, useRef} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ASK_AGAIN_MS, LANDING_MS, PATIENCE_MS, useOpening} from './opening'

let search: PromiseWithResolvers<string | null>
let missed: PromiseWithResolvers<boolean> | null = null
let [isHeldUp, isBehind]: boolean[] = []
const firstUnread = vi.fn(() => search.promise)
const asked = vi.fn((): Promise<boolean> | null => missed && missed.promise)
const chat = {reading: {firstUnread: () => firstUnread(), missed: () => asked()}, history: {isHeldUp: () => isHeldUp, isBehind: () => isBehind}}
vi.mock('./context', () => ({useChat: () => chat, useChatData: (read: (from: typeof chat) => unknown) => read(chat)}))

const [goTo, atBottom] = [vi.fn(), {current: true}]
let root: Root
/** How far the line is above the top of what's on screen. */
let above = 0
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
  firstUnread.mockClear()
  atBottom.current = true
  shown = []
  missed = null
  above = 500
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.className === 'unread-line' ? new DOMRect(0, -above, 300, 30) : new DOMRect(0, 0, 300, 600)
  })
  isHeldUp = isBehind = false
  search = Promise.withResolvers()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  dispatchEvent(new Event('pointercancel')) // a finger left down would hold up the next one
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  asked.mockReset()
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

describe('when what was missed hasn’t arrived yet', () => {
  beforeEach(() => { missed = Promise.withResolvers() })
  const arrive = (any: boolean, first: string | null) => act(async () => {
    search = Promise.withResolvers()
    missed!.resolve(any)
    search.resolve(first)
  })
  const touch = () => act(async () => void dispatchEvent(new Event('pointerdown')))

  it('shows at once what’s stored, takes nothing for read, and goes to the first new message once it’s there', async () => {
    await draw()
    await find(null)
    isOpen(false)
    await arrive(true, '$new')
    isOpen(true, '$new')
    expect(goTo).toHaveBeenCalledOnce()
  })

  it('goes back to the line when it was at the end, where the view follows what arrives', async () => {
    await draw()
    await find('$new')
    isOpen(false, '$new')
    await arrive(true, '$new')
    isOpen(true, '$new')
    expect(goTo).toHaveBeenCalledTimes(2)
  })

  it('doesn’t go anywhere from the line when nothing carried the view away', async () => {
    await draw()
    await find('$new')
    ;[atBottom.current, above] = [false, -60]
    await arrive(true, '$new')
    isOpen(true, '$new')
    expect(goTo).toHaveBeenCalledOnce()
  })

  it('goes nowhere until it knows where to, as what it found before may have been read elsewhere', async () => {
    await draw()
    await find('$old')
    search = Promise.withResolvers()
    await act(async () => missed!.resolve(true))
    isOpen(false, '$old')
    await draw({drawn: false}) // the list starts over
    await pass(LANDING_MS + 500)
    await draw()
    expect(goTo).toHaveBeenCalledOnce()
    await find('$new')
    isOpen(true, '$new')
    expect(goTo).toHaveBeenCalledTimes(2)
  })

  it('takes the line away when it turns out that all of it was read on another device', async () => {
    await draw()
    await find('$old')
    isOpen(false, '$old')
    await arrive(true, null)
    isOpen(true)
  })

  it('stays for somebody who has done something, and what they had seen by then says nothing about what came', async () => {
    await draw()
    await find(null)
    await touch()
    await act(async () => opening.vouch())
    isOpen(false)
    await arrive(true, '$new')
    isOpen(false, '$new')
    expect(goTo).not.toHaveBeenCalled()
    await act(async () => opening.vouch())
    isOpen(true, '$new')
  })

  it('takes a few for read that are on screen with the line, also for somebody who is writing', async () => {
    await draw()
    await find(null)
    await touch()
    above = -300
    await arrive(true, '$new')
    isOpen(true, '$new')
    expect(goTo).not.toHaveBeenCalled()
  })

  it('takes it all for read as usual when there was nothing', async () => {
    await draw()
    await find('$old')
    await touch()
    await arrive(false, '$later')
    isOpen(true, '$old')
    expect(goTo).toHaveBeenCalledOnce()
    expect(firstUnread, 'by now some of it counts as read').toHaveBeenCalledOnce()
  })

  it.each(['going to a message', 'sending one', 'losing their place'])('only draws the line after %s', async what => {
    await draw({jumping: what === 'going to a message'})
    await draw()
    if (what === 'sending one') await act(async () => opening.clear())
    if (what === 'losing their place') await act(async () => opening.doubt())
    isOpen(false)
    await arrive(true, '$new')
    isOpen(false, '$new')
    expect(goTo).not.toHaveBeenCalled()
    await act(async () => opening.vouch())
    isOpen(true, '$new')
  })

  it('is sure after sending a message when all that came has been read', async () => {
    await draw()
    await act(async () => opening.clear())
    await arrive(true, null)
    isOpen(true)
  })

  it('goes by what’s stored when that can’t be told', async () => {
    await draw()
    await find(null)
    await act(async () => missed!.reject(new Error('the room didn’t load')))
    isOpen(true)
  })

  it('asks again only after a while when a thread doesn’t open, and nothing counts as read until it does', async () => {
    isBehind = true
    let asks = 0
    asked.mockImplementation(() => (asks++ < 50 ? Promise.reject(new Error('it didn’t open')) : new Promise(() => {})))
    await draw()
    await find(null)
    asks = 0
    for (let seconds = 0; seconds < 3 * ASK_AGAIN_MS / 1000 + 1; seconds++) await pass(1000)
    expect(asks).toBe(3)
    isOpen(false)
    // Something else has opened it meanwhile, and it's whole.
    isBehind = false
    search = Promise.withResolvers()
    await draw()
    isOpen(false)
    await pass(ASK_AGAIN_MS)
    await find('$new')
    isOpen(true, '$new')
  })

  it('shows nothing for no longer than usual when it arrives while still searching', async () => {
    await draw()
    await pass(PATIENCE_MS - 100)
    search = Promise.withResolvers()
    await act(async () => missed!.resolve(true))
    await pass(100)
    isOpen(false)
  })

  it('searches again with the news when it wasn’t done', async () => {
    await draw()
    await arrive(true, '$new')
    isOpen(true, '$new')
    expect(firstUnread).toHaveBeenCalledTimes(2)
  })

  it('tries again when it failed before there was a connection, also if nothing was missed', async () => {
    await draw()
    await act(async () => search.reject(new Error('offline')))
    isOpen(false)
    await arrive(false, null)
    isOpen(true)
  })

  it('stays open and unsure without a connection', async () => {
    await draw()
    await act(async () => search.reject(new Error('offline')))
    await pass(60_000)
    await act(async () => opening.vouch())
    isOpen(false)
  })
})

describe('when a thread falls behind while it’s open', () => {
  const fallBehind = async () => {
    isBehind = true
    missed = Promise.withResolvers()
    await draw()
  }
  const catchUp = (any: boolean, first: string | null) => act(async () => {
    search = Promise.withResolvers()
    isBehind = false
    missed!.resolve(any)
    search.resolve(first)
  })

  it('takes nothing for read meanwhile, and then goes to what was missing', async () => {
    await draw()
    await find(null)
    isOpen(true)
    await fallBehind()
    await act(async () => opening.vouch())
    isOpen(false)
    await catchUp(true, '$new')
    isOpen(true, '$new')
    expect(goTo).toHaveBeenCalledOnce()
  })

  it('takes the line it had for no proof while it searches again: what was missing can be above that', async () => {
    await draw()
    await find('$old')
    isOpen(true, '$old')
    await act(async () => void dispatchEvent(new Event('pointerdown')))
    above = -200 // in view
    await fallBehind()
    search = Promise.withResolvers()
    await act(async () => {
      isBehind = false
      missed!.resolve(true)
    })
    await draw()
    isOpen(false, '$old')
    above = 500
    atBottom.current = false
    await find('$new')
    isOpen(false, '$new')
  })

  it.each([['goes on to what came in above', -60, true], ['stays where a screen reader has gone', -200, false]])('%s, from the line it had', async (_, where, goes) => {
    await draw()
    await find('$old')
    goTo.mockClear()
    ;[atBottom.current, above] = [false, where]
    await fallBehind()
    await catchUp(true, '$new')
    isOpen(true, '$new')
    expect(goTo).toHaveBeenCalledTimes(goes ? 1 : 0)
  })

  it('leaves somebody alone who has been doing something since long before', async () => {
    await draw()
    await find('$old')
    await act(async () => void dispatchEvent(new Event('wheel')))
    goTo.mockClear()
    above = 500
    await fallBehind()
    await catchUp(true, '$new')
    isOpen(false, '$new')
    expect(goTo).not.toHaveBeenCalled()
  })

  it('gives the same `clear` and `vouch` all along, or what follows from them would happen again', async () => {
    await draw()
    await find(null)
    const {clear, vouch, doubt} = opening
    await fallBehind()
    expect([opening.clear, opening.vouch, opening.doubt]).toEqual([clear, vouch, doubt])
    await catchUp(true, '$new')
    expect([opening.clear, opening.vouch, opening.doubt]).toEqual([clear, vouch, doubt])
  })

  it('goes on as before when nothing was missing', async () => {
    await draw()
    await find(null)
    await fallBehind()
    await catchUp(false, '$later')
    await draw()
    isOpen(true)
    expect(goTo).not.toHaveBeenCalled()
  })

  it('isn’t stuck when it hears late that nothing is missing any more', async () => {
    await draw()
    await find(null)
    await fallBehind()
    await act(async () => { // `isBehind` changes only with the next notice
      missed!.resolve(false)
      missed = null
    })
    isBehind = false
    await draw()
    isOpen(true)
  })
})
