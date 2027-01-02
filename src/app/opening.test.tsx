import {act, useRef} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Message} from '@/chat/api'
import {ASK_AGAIN_MS, LANDING_MS, PATIENCE_MS, useOpening, WAKE_MS} from './opening'
import {TOP_GAP_PX} from './steadyScroll'

let search: PromiseWithResolvers<string | null>
let missed: PromiseWithResolvers<boolean> | null = null
let [isHeldUp, isBehind, hasOlder]: boolean[] = []
let messages: Message[] = []
const firstUnread = vi.fn(() => search.promise)
const asked = vi.fn((): Promise<boolean> | null => missed && missed.promise)
const chat = {messages: () => messages, reading: {firstUnread: () => firstUnread(), missed: () => asked()}, history: {isHeldUp: () => isHeldUp, isBehind: () => isBehind, hasOlder: () => hasOlder}}
vi.mock('./context', () => ({useChat: () => chat, useChatData: (read: (from: typeof chat) => unknown) => read(chat)}))

const [goTo, goToBottom, goOn, atBottom] = [vi.fn(), vi.fn(), vi.fn(), {current: true}]
let stopped = false
const isStopped = () => stopped
const isSentTo = () => false
let root: Root
/** A whole tap. Until it's over, no line is drawn (`useStill`). */
const touch = () => act(async () => {
  for (const type of ['pointerdown', 'pointerup', 'click']) dispatchEvent(new Event(type))
  await vi.advanceTimersByTimeAsync(0)
})
/** How far the line is above the top of what's on screen. */
let above = 0
let opening: ReturnType<typeof useOpening>
/** Every `showing` that was drawn, to see that a conversation never vanishes. */
let shown: boolean[]
let sureWhileAway: boolean
const Room = ({drawn = true, jumping = false, failed = false, isAway = false, isUnattended = false, isAllDrawn = true}) => {
  const scroller = useRef<HTMLDivElement>(null)
  opening = useOpening('!r', scroller, drawn, {goTo, goToBottom, goOn, atBottom, isStopped, isSentTo}, {jumping, failed, isAway, isUnattended, isAllDrawn})
  shown.push(opening.showing)
  if (isAway) sureWhileAway ||= opening.sure
  return <><div ref={scroller}>{drawn && opening.line && <p className="unread-line" />}</div><textarea /></>
}
const draw = (props: Parameters<typeof Room>[0] = {}) => act(async () => root.render(<Room {...props} />))
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
/** It comes while nobody has drawn anything new. */
const say = (eventId: string, mine = false) => { messages = [...messages, {eventId, mine} as Message] }
const find = (id: string | null) => act(async () => search.resolve(id))
const isOpen = (sure: boolean, unreadFrom: string | null = null) => expect(opening).toMatchObject({showing: true, sure, unreadFrom})

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  goTo.mockReset()
  goToBottom.mockReset()
  goOn.mockReset()
  for (const go of [goTo, goToBottom, goOn]) go.mockImplementation(() => { stopped = false })
  firstUnread.mockClear()
  atBottom.current = true
  shown = []
  sureWhileAway = false
  missed = null
  messages = []
  stopped = false
  above = 500
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.className === 'unread-line' ? new DOMRect(0, -above, 300, 30) : new DOMRect(0, 0, 300, 600)
  })
  isHeldUp = isBehind = hasOlder = false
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
    await act(async () => (end === 'clear' ? opening.clear(true) : opening.doubt()))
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
    say('$new')
    await arrive(true, '$new')
    isOpen(false, '$new')
    expect(goTo).not.toHaveBeenCalled()
    await act(async () => opening.vouch())
    isOpen(true, '$new')
  })

  it.each(['went to the end', 'sent something'])('believes somebody who %s when it was all there already, and only then hears that it is', async what => {
    await draw()
    await find('$new')
    say('$new')
    await touch()
    await act(async () => (what === 'sent something' ? opening.clear(true) : opening.vouch()))
    await arrive(true, '$new')
    isOpen(true, '$new')
  })

  it.each(['while', 'after'])('believes nobody whose message goes out %s the page was hidden before it was all there', async when => {
    await draw()
    await find(null)
    await touch()
    say('$new')
    await draw({isAway: true, isUnattended: true})
    if (when === 'while') await act(async () => opening.clear(true))
    await draw()
    if (when === 'after') await act(async () => opening.clear(true))
    await arrive(true, '$new')
    isOpen(false, '$new')
  })

  it('goes by which messages were there, not by how many', async () => {
    messages = ['$1', '$2', '$3'].map(eventId => ({eventId, mine: false}) as Message)
    await draw()
    await find(null)
    await touch()
    await act(async () => opening.vouch())
    messages = ['$1', '$missed', '$3'].map(eventId => ({eventId, mine: false}) as Message)
    await arrive(true, '$missed')
    isOpen(false, '$missed')
  })

  it('believes nobody who did something before there was anything to see', async () => {
    await draw()
    say('$new')
    await draw()
    await act(async () => opening.vouch())
    await find(null)
    await touch()
    await arrive(true, '$new')
    isOpen(false, '$new')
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
    if (what === 'sending one') await act(async () => opening.clear(true))
    if (what === 'losing their place') await act(async () => opening.doubt())
    isOpen(false)
    say('$new')
    await arrive(true, '$new')
    isOpen(false, '$new')
    expect(goTo).not.toHaveBeenCalled()
    await act(async () => opening.vouch())
    isOpen(true, '$new')
  })

  it('is sure after sending a message when all that came has been read', async () => {
    await draw()
    await act(async () => opening.clear(true))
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
  const fallBehind = async (props?: Parameters<typeof draw>[0]) => {
    isBehind = true
    missed = Promise.withResolvers()
    await draw(props)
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
    for (const id of ['$new', '$old']) say(id)
    await catchUp(true, '$new')
    isOpen(true, '$new')
    expect(goTo).toHaveBeenCalledTimes(goes ? 1 : 0)
  })

  it.each([['goes there also for somebody who has done something before', 'before', true], ['leaves somebody alone who does something meanwhile', 'after', false]])('%s', async (_, when, goes) => {
    const doSomething = () => act(async () => void dispatchEvent(new Event('wheel')))
    await draw()
    await find(null)
    goTo.mockClear()
    if (when === 'before') await doSomething()
    await fallBehind()
    if (when === 'after') await doSomething()
    await catchUp(true, '$new')
    expect(goTo).toHaveBeenCalledTimes(goes ? 1 : 0)
  })

  it('stays at the line that somebody reads at when what was missed is further down', async () => {
    await draw()
    await find('$old')
    goTo.mockClear()
    ;[atBottom.current, above] = [false, -60]
    await fallBehind()
    for (const id of ['$old', '$new']) say(id)
    await catchUp(true, '$new')
    expect([goTo.mock.calls.length, opening.unreadFrom]).toEqual([0, '$new'])
  })

  it('still goes where it was on its way to if nothing was missing', async () => {
    await draw({drawn: false})
    await find('$old')
    await fallBehind({drawn: false})
    await catchUp(false, '$old')
    expect(goTo).not.toHaveBeenCalled()
    await draw()
    expect(goTo).toHaveBeenCalledOnce()
  })

  it('doesn’t get in the way of a jump', async () => {
    await draw({jumping: true})
    await fallBehind({jumping: true})
    await catchUp(true, '$new')
    expect(goTo).not.toHaveBeenCalled()
  })

  it('leaves somebody alone who has scrolled up', async () => {
    await draw()
    await find('$old')
    await act(async () => void dispatchEvent(new Event('wheel')))
    goTo.mockClear()
    ;[above, atBottom.current] = [500, false]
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
    say('$later')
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

describe('while somebody was away', () => {
  /** At the end, where all has been read. */
  const open = async () => {
    say('$old')
    await draw()
    await find(null)
    isOpen(true)
  }
  const leave = async (how: 'hidden' | 'cut off' = 'hidden') => {
    if (how === 'cut off') missed = Promise.withResolvers()
    await draw({isAway: true, isUnattended: how === 'hidden'})
    stopped = atBottom.current // as the view does by itself
    search = Promise.withResolvers()
  }
  const comeBack = async () => {
    await draw()
    await pass(0)
  }

  it('goes to the first message that came while the page was hidden', async () => {
    await open()
    await leave()
    expect(sureWhileAway, 'from the first drawing on, or what comes with it counts as read').toBe(false)
    say('$new')
    await comeBack()
    expect(opening.sure, 'until it’s known what was missed').toBe(false)
    atBottom.current = false // there's more below than fits
    await find('$new')
    isOpen(true, '$new')
    expect(goTo).toHaveBeenCalledOnce()
    expect(shown.slice(shown.indexOf(true))).not.toContain(false)
  })
  it('goes on from a line that wasn’t sure yet, also if nothing had arrived when it opened', async () => {
    ;[isBehind, missed] = [true, Promise.withResolvers()]
    await draw({isAway: true})
    await find('$third') // of those that are here
    expect(goTo).toHaveBeenCalledOnce()
    ;[atBottom.current, above, search] = [false, -TOP_GAP_PX, Promise.withResolvers()]
    await draw()
    isBehind = false
    await act(async () => {
      missed!.resolve(true)
      missed = null
    })
    await find('$first')
    isOpen(true, '$first')
    expect(goTo).toHaveBeenCalledTimes(2)
  })
  it('goes there after a sleep that was too short to be noticed, when it comes a moment later', async () => {
    await open()
    await leave()
    await comeBack()
    await pass(WAKE_MS - 100)
    say('$new')
    await draw()
    expect(opening.sure, 'it can have been held up').toBe(false)
    expect([goToBottom.mock.calls, goOn.mock.calls], 'nor is it followed').toEqual([[], []])
    await pass(100)
    await find('$new')
    isOpen(true, '$new')
    expect(goTo).toHaveBeenCalledOnce()
  })
  it('goes to the first one only once a thread has those in between, which can take longer than that moment', async () => {
    await open()
    await leave()
    await comeBack()
    ;[isBehind, missed] = [true, Promise.withResolvers()]
    say('$third') // the newest are here first
    await draw()
    await pass(WAKE_MS)
    await find('$third') // for whoever asks by now
    ;[atBottom.current, above, search] = [false, -TOP_GAP_PX, Promise.withResolvers()]
    messages = ['$old', '$first', '$second', '$third'].map(eventId => ({eventId, mine: false}) as Message)
    isBehind = false
    await act(async () => {
      missed!.resolve(true)
      missed = null
    })
    await draw()
    await find('$first')
    expect(opening).toMatchObject({unreadFrom: '$first', line: '$first'})
  })
  it.each(['a room', 'a thread that had just fallen behind'])('looks again if it was hidden before anybody knew what was there: %s', async what => {
    say('$old')
    if (what === 'a room') await draw({isAway: true, isUnattended: true})
    else {
      await draw()
      await find(null)
      ;[isBehind, missed] = [true, Promise.withResolvers()]
      await draw()
      await draw({isAway: true, isUnattended: true})
    }
    await find(null)
    say('$new')
    isBehind = false
    search = Promise.withResolvers()
    await act(async () => {
      missed?.resolve(false)
      missed = null
    })
    await comeBack()
    await find('$new')
    expect(opening.unreadFrom).toBe('$new')
  })
  it('asks only now and then while a room can’t be opened', async () => {
    await open()
    asked.mockClear()
    asked.mockImplementation(() => (asked.mock.calls.length < 50 ? Promise.reject(new Error('it didn’t open')) : new Promise(() => {})))
    await draw({isAway: true})
    for (let seconds = 0; seconds < 3 * ASK_AGAIN_MS / 1000 + 1; seconds++) await pass(1000)
    expect(asked.mock.calls.length).toBeLessThan(6)
  })
  it('looks again after it failed, also when nothing more has come', async () => {
    await open()
    await leave()
    say('$new')
    await comeBack()
    await act(async () => search.reject(new Error('the connection was gone by then')))
    isOpen(false)
    await leave('cut off')
    await comeBack()
    await act(async () => missed!.resolve(false))
    await find('$new')
    isOpen(true, '$new')
  })
  it('believes nobody about what isn’t drawn yet', async () => {
    await open()
    await leave('cut off')
    await draw()
    say('$new')
    await act(async () => opening.vouch())
    await act(async () => missed!.resolve(true))
    isOpen(false)
    await leave('cut off')
    say('$newer')
    await draw({isAllDrawn: false})
    await act(async () => opening.vouch())
    await draw()
    await act(async () => missed!.resolve(true))
    isOpen(false)
  })
  it.each(['while the page is hidden', 'while cut off', 'just after that'] as const)('believes nobody whose message goes out %s, about what they missed', async when => {
    await open()
    const isUnattended = when !== 'while cut off'
    await leave(isUnattended ? 'hidden' : 'cut off')
    say('$new')
    await draw({isAway: true, isUnattended})
    if (when !== 'just after that') await act(async () => opening.clear(true))
    missed = Promise.withResolvers()
    await comeBack()
    if (when === 'just after that') await act(async () => opening.clear(true))
    await act(async () => missed!.resolve(true))
    isOpen(false)
  })
  it('goes on counting what’s seen after sending something without a connection', async () => {
    await open()
    await leave('cut off')
    await act(async () => opening.clear(true))
    expect(opening).toMatchObject({counts: true, sure: false})
  })
  it('goes there after the connection was gone, once it’s all there', async () => {
    await open()
    await leave('cut off')
    say('$new')
    await comeBack()
    expect(firstUnread).toHaveBeenCalledOnce()
    await act(async () => missed!.resolve(true))
    await find('$new')
    isOpen(true, '$new')
    expect(goTo).toHaveBeenCalledOnce()
  })
  it('goes by the messages too, when the last of them came just before anybody noticed', async () => {
    await open()
    say('$new')
    await leave('cut off')
    await comeBack()
    await act(async () => missed!.resolve(false))
    await find('$new')
    expect(goTo).toHaveBeenCalledOnce()
  })
  it('counts as missed what came during a tap and wasn’t drawn by the time they were away', async () => {
    await open()
    atBottom.current = false
    say('$undrawn')
    await draw({isAllDrawn: false})
    await leave('cut off')
    say('$new')
    await comeBack()
    await act(async () => missed!.resolve(true))
    await find('$old')
    expect(opening).toMatchObject({unreadFrom: '$old', line: '$undrawn'})
  })
  it('goes on as before when nothing came, or only something of one’s own', async () => {
    await open()
    await leave()
    say('$mine', true)
    await comeBack()
    await pass(WAKE_MS)
    isOpen(true)
    expect(firstUnread).toHaveBeenCalledOnce()
    expect(goToBottom).toHaveBeenCalledOnce()
  })
  it('goes to the end when it was all read on another device', async () => {
    await open()
    await leave()
    say('$new')
    await comeBack()
    expect(goToBottom).not.toHaveBeenCalled()
    await find(null)
    isOpen(true)
    expect(goToBottom).toHaveBeenCalledOnce()
  })
  it('leaves somebody where they are who had scrolled up, or does something before it’s found', async () => {
    await open()
    atBottom.current = false
    await leave()
    say('$new')
    await comeBack()
    await find('$new')
    isOpen(false, '$new')
    await leave()
    stopped = true
    say('$newer')
    await comeBack()
    await act(async () => void dispatchEvent(new Event('keydown')))
    await find('$new')
    isOpen(false, '$new')
    expect(goTo).not.toHaveBeenCalled()
    expect(goOn, 'and follows no further').toHaveBeenCalled()
  })
  it('leaves somebody at the message they were on their way to when they left', async () => {
    await draw({jumping: true})
    await draw({jumping: true, isAway: true, isUnattended: true})
    say('$new')
    await draw()
    search.resolve('$new')
    await pass(0)
    expect(opening.unreadFrom).toBe('$new')
    expect(goTo).not.toHaveBeenCalled()
  })
  it('leaves somebody at the message they went to without a connection', async () => {
    await open()
    await leave('cut off')
    await draw({isAway: true, jumping: true})
    await act(async () => void dispatchEvent(new Event('pointerdown')))
    await draw({isAway: true})
    stopped = false
    say('$new')
    await comeBack()
    await act(async () => missed!.resolve(true))
    await find('$new')
    isOpen(false, '$new')
    expect(goTo).not.toHaveBeenCalled()
  })
  it('goes also for somebody who had done something before they left', async () => {
    await open()
    await act(async () => void dispatchEvent(new Event('keydown')))
    await leave()
    say('$new')
    await comeBack()
    await find('$new')
    expect(goTo).toHaveBeenCalledOnce()
  })
  it('stays at the line where somebody was reading', async () => {
    await open()
    await leave()
    say('$new')
    await comeBack()
    await find('$new')
    goTo.mockClear()
    ;[atBottom.current, above] = [false, -TOP_GAP_PX]
    await leave()
    say('$newer')
    await comeBack()
    await find('$newer')
    expect(opening.unreadFrom).toBe('$newer')
    expect(goTo).not.toHaveBeenCalled()
  })
  it('draws no line between messages that somebody is reading, and leaves one alone that’s in sight', async () => {
    await open()
    atBottom.current = false // scrolled up, and the server hasn't heard yet how far they've read
    await leave()
    say('$new')
    await comeBack()
    await find('$old')
    expect(opening).toMatchObject({unreadFrom: '$old', line: '$new'})
    above = -100
    await leave()
    say('$newer')
    await comeBack()
    await find('$newer')
    expect(opening).toMatchObject({unreadFrom: '$newer', line: '$new'})
    above = 500
    await leave()
    say('$newest')
    await comeBack()
    await find('$newest')
    expect(opening).toMatchObject({unreadFrom: '$newest', line: '$newest'})
  })
  describe('and the first unread one wasn’t here before they left', () => {
    const [seen, late, latest] = ['$seen', '$late', '$latest'].map(eventId => ({eventId, mine: false}) as Message)
    const comeBackTo = async (all: Message[]) => {
      await open()
      messages = [messages[0], seen]
      await draw()
      await leave()
      messages = all
      await comeBack()
      await find('$late')
    }
    it('goes to it when it has come into the middle', async () => {
      hasOlder = true
      await comeBackTo([{eventId: '$old', mine: false} as Message, late, seen, latest])
      expect(opening).toMatchObject({unreadFrom: '$late', line: '$late'})
    })
    it('goes to it when it has come to the beginning, and that’s all there is', async () => {
      await comeBackTo([late, {eventId: '$old', mine: false} as Message, seen, latest])
      expect(opening).toMatchObject({unreadFrom: '$late', line: '$late'})
    })
    it('goes to what they missed when older ones hadn’t been loaded, because it can have been left behind', async () => {
      hasOlder = true
      await comeBackTo([late, {eventId: '$old', mine: false} as Message, seen, latest])
      expect(opening).toMatchObject({unreadFrom: '$late', line: '$latest'})
    })
  })
  describe('and is back before all has come', () => {
    /** They're reading, and the line is far below. */
    const comeBackEarly = async () => {
      await open()
      atBottom.current = false
      await leave('cut off')
      say('$new')
      await act(async () => {
        missed!.resolve(true)
        missed = Promise.withResolvers() // for what comes from then on
      })
      await draw({isAway: true, drawn: false}) // the list has started over
      await find('$old')
      ;[above, search] = [-900, Promise.withResolvers()]
      await draw()
      expect(opening).toMatchObject({unreadFrom: '$old', line: '$new'})
    }
    const hearTheRest = () => act(async () => {
      say('$newer')
      missed!.resolve(true)
      missed = null
    })

    it('puts the line above the first message they missed, not above what they’re reading', async () => {
      await comeBackEarly()
      await hearTheRest()
      await find('$old')
      expect(opening).toMatchObject({unreadFrom: '$old', line: '$new'})
      expect(goTo).not.toHaveBeenCalled()
    })
    it('is sure for somebody who was at the end, when it comes in two parts', async () => {
      await open()
      await leave('cut off')
      say('$new')
      await act(async () => {
        missed!.resolve(true)
        missed = Promise.withResolvers()
      })
      await find('$new')
      search = Promise.withResolvers()
      await draw()
      await hearTheRest()
      await find('$new')
      await draw()
      expect(opening).toMatchObject({unreadFrom: '$new', line: '$new', sure: true, counts: true})
      ;[isBehind, missed] = [true, Promise.withResolvers()] // as a thread can be later, while they look
      await draw()
      expect(opening).toMatchObject({sure: false, counts: false})
      await act(async () => void dispatchEvent(new Event('wheel')))
      expect(opening, 'what they read then is seen, but not told').toMatchObject({sure: false, counts: true})
    })
    it('goes only by the last time once all of it is here', async () => {
      await comeBackEarly()
      await hearTheRest()
      await find('$old')
      await leave()
      say('$third')
      await comeBack()
      await find('$old')
      expect(opening).toMatchObject({unreadFrom: '$old', line: '$third'})
    })
    it('leaves the line that they’re at where it is', async () => {
      await comeBackEarly()
      above = -TOP_GAP_PX
      await hearTheRest()
      await find('$old')
      expect(opening).toMatchObject({unreadFrom: '$old', line: '$new'})
      expect(goTo).not.toHaveBeenCalled()
    })
    describe('when the place where they were reading was given up', () => {
      const giveUp = async () => {
        await open()
        atBottom.current = false
        await leave('cut off')
        say('$new')
        await draw() // back, but it isn't known yet what else has come
        await act(async () => opening.doubt())
      }
      it('puts the line above the first message they missed, too', async () => {
        await giveUp()
        await hearTheRest()
        await find('$old')
        expect(opening).toMatchObject({unreadFrom: '$old', line: '$new'})
        expect(goTo).not.toHaveBeenCalled()
      })
      it('does so also when a part of it was here before', async () => {
        await comeBackEarly()
        await act(async () => opening.doubt())
        await hearTheRest()
        await find('$old')
        expect(opening).toMatchObject({unreadFrom: '$old', line: '$new'})
      })
      it('does so also when the rest comes in two parts, as it can in a thread', async () => {
        await giveUp()
        isBehind = true
        await act(async () => {
          missed!.resolve(true)
          missed = Promise.withResolvers()
        })
        await draw()
        await find('$old')
        expect(opening.line).toBe('$new')
        search = Promise.withResolvers()
        isBehind = false
        above = 500 // the line is out of sight, so it can change
        await hearTheRest()
        await find('$old')
        expect(opening).toMatchObject({unreadFrom: '$old', line: '$new'})
      })
      it('isn’t sure when they see that line, because there are unread ones above', async () => {
        await giveUp()
        ;[atBottom.current, above] = [true, -300]
        await hearTheRest()
        await find('$old')
        await draw()
        expect(opening).toMatchObject({line: '$new', sure: false})
      })
      it('nor when the view goes there because they were away again', async () => {
        await giveUp()
        ;[atBottom.current, above] = [true, -300]
        await leave()
        await hearTheRest()
        await comeBack()
        await find('$old')
        expect(goTo).toHaveBeenCalled()
        await pass(WAKE_MS)
        await draw()
        expect(opening).toMatchObject({line: '$new', sure: false})
      })
    })
  })
  it('goes by the last time they were away, also when they touched the chat after the one before', async () => {
    await open()
    atBottom.current = false
    await leave()
    say('$new')
    await comeBack()
    await touch()
    await find('$old')
    expect(opening.line).toBe('$new')
    await leave()
    say('$newer')
    await comeBack()
    await find('$old')
    expect(opening.line).toBe('$newer')
  })
  it('goes by the last time they were away, also when nothing more came after the first part', async () => {
    await open()
    atBottom.current = false
    await leave('cut off')
    say('$new')
    isBehind = true
    await act(async () => {
      missed!.resolve(true)
      missed = Promise.withResolvers()
    })
    await draw()
    await find('$old')
    expect(opening.line).toBe('$new')
    isBehind = false
    await act(async () => {
      missed!.resolve(false)
      missed = null
    })
    await draw()
    say('$seen')
    await draw()
    above = 500
    await leave()
    say('$newer')
    await comeBack()
    await find('$old')
    expect(opening.line).toBe('$newer')
  })
  it('isn’t over while they’re still away, also when nothing has come', async () => {
    await open()
    atBottom.current = false
    await leave('cut off')
    await act(async () => {
      missed!.resolve(false)
      missed = Promise.withResolvers()
    })
    say('$new')
    await draw()
    await act(async () => {
      missed!.resolve(true)
      missed = null
    })
    await find('$old')
    expect(opening).toMatchObject({unreadFrom: '$old', line: '$new'})
  })
  it('isn’t over when a thread is behind again at once', async () => {
    await open()
    atBottom.current = false
    await leave('cut off')
    say('$new')
    isBehind = true
    const next = async (hasMore: boolean) => {
      await act(async () => {
        missed!.resolve(hasMore)
        missed = Promise.withResolvers()
      })
      await draw()
      await find('$old')
    }
    await draw()
    await next(true)
    await next(false)
    say('$newer')
    search = Promise.withResolvers()
    above = 500 // the line is out of sight, so it can change
    await next(true)
    expect(opening).toMatchObject({unreadFrom: '$old', line: '$new'})
  })
  it('isn’t over when the server refuses to say where the first one is', async () => {
    await open()
    atBottom.current = false
    await leave()
    say('$new')
    await comeBack()
    await act(async () => search.reject(new Error('refused')))
    await leave()
    await comeBack()
    await pass(WAKE_MS) // nothing more comes
    await find('$old')
    expect(opening).toMatchObject({unreadFrom: '$old', line: '$new'})
  })
  it('goes by the first time when the view hasn’t gone there yet', async () => {
    await open()
    await leave()
    say('$new')
    await draw({isAllDrawn: false})
    await pass(0)
    await find('$old')
    expect(goTo).not.toHaveBeenCalled()
    await leave()
    say('$newer')
    await comeBack()
    await find('$old')
    expect(opening.line).toBe('$new')
  })
  it('waits for what isn’t drawn during a tap, or that would be followed to the end', async () => {
    await open()
    await leave()
    say('$new')
    await draw({isAllDrawn: false})
    await pass(0)
    await find('$new')
    expect(goTo).not.toHaveBeenCalled()
    await draw()
    await pass(0)
    expect(goTo).toHaveBeenCalledOnce()
  })
  it('asks only once somebody is back', async () => {
    await open()
    asked.mockClear()
    await leave()
    await pass(60_000)
    expect(asked).not.toHaveBeenCalled()
    await comeBack()
    expect(asked).toHaveBeenCalled()
  })
  it('counts what somebody sees without a connection, and says nothing of it', async () => {
    await open()
    await leave('cut off')
    expect(opening).toMatchObject({counts: true, sure: false})
  })
  it('still goes there when a lost place was given up, but only from the end', async () => {
    await open()
    await leave()
    say('$new')
    await comeBack()
    await act(async () => opening.doubt())
    await find('$new')
    expect(goTo).toHaveBeenCalledOnce()
    goTo.mockClear()
    // Also if the end of it is only noticed during the search.
    stopped = false
    await leave('cut off')
    say('$later')
    await act(async () => {
      missed!.resolve(true)
      missed = null
    })
    await comeBack()
    await act(async () => opening.doubt())
    await find('$later')
    expect(goTo).toHaveBeenCalledOnce()
    goTo.mockClear()
    atBottom.current = false
    await leave()
    say('$newer')
    await comeBack()
    await act(async () => opening.doubt())
    atBottom.current = true
    await find('$new')
    expect(goTo).not.toHaveBeenCalled()
  })
})
