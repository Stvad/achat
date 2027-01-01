import {act, StrictMode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {THERE_MS} from '@/app/attendance'
import {AppProvider} from '@/app/context'
import {backgroundFacet, messageExtrasFacet, roomSignsFacet, roomWordsFacet, timelineButtonsFacet, type BackgroundWork, type Contributed, type TimelineNow, type TimelineWays} from '@/app/extensionPoints'
import type {Message, NewReaction, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {reactionsFeature} from '../reactions'
import {roomWordsFeature} from '../roomWords'
import {newReactionsFeature} from '.'

const ROOM = '!r'
const runtime = resolveFacetRuntimeSync([...reactionsFeature, ...newReactionsFeature, ...roomWordsFeature])
const one = (eventId: string, key: string, threadId: string | null = null): NewReaction => ({eventId, threadId, key, by: '@b', at: 1, isJustNow: false})

let unseen: readonly NewReaction[]
let version = 0
const listeners = new Set<() => void>()
const seen = vi.fn((_: string, eventId: string) => {
  unseen = unseen.filter(each => each.eventId !== eventId)
  version++
  listeners.forEach(listener => listener())
})
const lookingAt = vi.fn()
const chatIn = (here: string | null = null) => standIn({
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version,
  threads: {here},
  newReactions: {unseen: () => unseen, seen, lookingAt},
})
beforeEach(() => { unseen = [] })
afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

const newReaction = {who: 'Anna', key: '❤️', text: 'See you at 8', at: 5}
const room = (over: Partial<RoomSummary>) => ({preview: 'Bea: hi', lastActivity: 4, newReaction: null, newOnlyInThreads: 0, ...over}) as RoomSummary
it.each([
  [room({}), 'Bea: hi', null],
  [room({newReaction}), 'Anna reacted ❤️ to “See you at 8”', 'New reaction'],
  [room({newReaction: {...newReaction, key: '', text: ''}}), 'Anna reacted to your message', 'New reaction'],
  [room({newReaction, lastActivity: 6}), 'Bea: hi', 'New reaction'],
  [room({newReaction, lastActivity: 5}), 'Bea: hi', 'New reaction'],
  [room({newReaction, newOnlyInThreads: 2}), '2 new in threads', 'New reaction'],
])('the list says so until something newer was said, and has a heart until the chat is opened', (summary, words, label) => {
  const at = {room: summary, isOpen: false}
  expect(runtime.read(roomWordsFacet).reduceRight<string | undefined>((said, source) => said ?? source.words(at)?.text, undefined)).toBe(words)
  expect(runtime.read(roomSignsFacet).map(({sign}) => sign(at)?.label ?? null)).toEqual([label])
})

const button = runtime.read(timelineButtonsFacet).find(({id}) => id === 'new-reaction')!
const now = (here: string | null = null) => ({chat: chatIn(here), roomId: ROOM}) as TimelineNow
const goToId = vi.fn(async () => true)
const press = async () => button.run({...now(), goToId} as unknown as TimelineNow & TimelineWays)
it('a button leads to each message, the one with the newest first, until each was on the screen', async () => {
  expect(button.show(now())).toBeNull()
  await press()
  unseen = [one('$b', '❤️'), one('$a', '👍'), one('$b', '👍'), one('$c', '👍', '$root')]
  expect(button.show(now())).toMatchObject({label: 'Go to the last of 3 messages with a new reaction', count: 3})
  await press()
  await press()
  expect(goToId.mock.calls).toEqual([['$b'], ['$a']])
  expect(seen, 'only once they’re there').not.toHaveBeenCalled()
  unseen = [one('$b', '❤️'), one('$c', '👍', '$root')]
  await press()
  await press()
  expect(goToId.mock.calls.slice(2)).toEqual([['$c'], ['$b']])
  expect(seen.mock.calls, 'that can’t be shown, it seems').toEqual([[ROOM, '$b']])
  expect(button.show(now())).toMatchObject({label: 'Go to the message with a new reaction', count: 0})
  unseen = [{...one('$b', '🎉'), at: 2}, ...unseen]
  await press()
  expect(goToId).toHaveBeenLastCalledWith('$b')
  expect(seen, 'which has another one now').toHaveBeenCalledOnce()
})
it('it isn’t there for one that comes with its message on the screen', () => {
  unseen = [{...one('$j', '❤️'), isJustNow: true}]
  expect(button.show(now())).toBeNull()
})
it('in a thread it’s only about that one, with the message that it’s about', () => {
  unseen = [one('$a', '👍'), one('$root', '👍'), one('$c', '👍', '$root'), one('$d', '👍', '$other')]
  expect(button.show(now('$root'))).toMatchObject({count: 2})
})

it('says which room is on the screen, and that none is while achat isn’t', () => {
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  location.hash = '#/room/!r'
  const work = runtime.read(backgroundFacet).find(({id}) => id === 'new-reactions') as BackgroundWork
  const end = work.start(chatIn(), {} as Contributed)
  expect(lookingAt).toHaveBeenLastCalledWith(ROOM)
  location.hash = ''
  dispatchEvent(new HashChangeEvent('hashchange'))
  expect(lookingAt).toHaveBeenLastCalledWith(null)
  location.hash = '#/room/!r'
  dispatchEvent(new HashChangeEvent('hashchange'))
  visible.mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  expect(lookingAt).toHaveBeenLastCalledWith(null)
  visible.mockReturnValue('visible')
  dispatchEvent(new Event('keydown'))
  expect(lookingAt).toHaveBeenLastCalledWith(ROOM)
  vi.useFakeTimers({now: Date.now() + THERE_MS})
  dispatchEvent(new HashChangeEvent('hashchange'))
  vi.useRealTimers()
  expect(lookingAt, 'nobody is there any more').toHaveBeenLastCalledWith(null)
  end()
  const {calls: {length: before}} = lookingAt.mock
  dispatchEvent(new HashChangeEvent('hashchange'))
  document.dispatchEvent(new Event('visibilitychange'))
  expect(lookingAt).toHaveBeenCalledTimes(before)
  location.hash = ''
})

describe('under a message', () => {
  const message = {id: '1', eventId: '$a', roomId: ROOM, reactions: [{key: '👍', count: 1, mine: false, by: ['@b']}, {key: '🎉', count: 1, mine: false, by: ['@c']}]} as unknown as Message
  const Reactions = runtime.read(messageExtrasFacet).find(({id}) => id === 'reactions')!.Component
  let page: HTMLElement
  let root: Root
  let scroll: (isIntersecting: boolean) => void
  /** What lies over the reactions. */
  let over: Element | null
  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.useFakeTimers({toFake: ['setInterval', 'clearInterval']})
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const observers = new Set<(entries: {isIntersecting: boolean}[]) => void>()
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private act: (entries: {isIntersecting: boolean}[]) => void) {}
      observe() { observers.add(this.act) }
      disconnect() { observers.delete(this.act) }
    })
    scroll = isIntersecting => act(() => observers.forEach(tell => tell([{isIntersecting: !isIntersecting}, {isIntersecting}])))
    over = null
    document.elementFromPoint = () => over ?? page.querySelector('.reactions .chip')
    page = document.body.appendChild(document.createElement('div'))
    root = createRoot(page)
    unseen = [one('$a', '👍'), one('$b', '🎉')]
    await act(async () => root.render(<StrictMode><AppProvider chat={chatIn()} runtime={runtime}><Reactions message={message} /></AppProvider></StrictMode>))
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    page.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const lit = () => [...page.querySelectorAll('[data-new]')].map(({textContent}) => textContent)

  it('those that nobody has seen stand out until they’re on the screen', () => {
    expect(lit()).toEqual(['👍 1'])
    expect([...page.querySelectorAll('.chip')].map(chip => chip.getAttribute('aria-label'))).toEqual(['👍 1, new', '🎉 1'])
    scroll(false)
    expect(seen).not.toHaveBeenCalled()
    scroll(true)
    expect(seen.mock.calls).toEqual([[ROOM, '$a']])
    expect(lit()).toEqual([])
    act(() => void vi.advanceTimersByTime(5000))
    expect(seen).toHaveBeenCalledOnce()
    act(() => {
      unseen = [one('$b', '🎉')]
      version++
      listeners.forEach(listener => listener())
    })
    const looks = vi.spyOn(document, 'elementFromPoint')
    scroll(true)
    act(() => void vi.advanceTimersByTime(5000))
    expect(looks, 'nothing looks any more').not.toHaveBeenCalled()
  })

  it('not while something lies over them, or nobody looks', () => {
    over = document.body
    scroll(true)
    act(() => void vi.advanceTimersByTime(1000))
    expect(seen).not.toHaveBeenCalled()
    over = null
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => void vi.advanceTimersByTime(1000))
    expect(seen).not.toHaveBeenCalled()
    visible.mockReturnValue('visible')
    act(() => void vi.advanceTimersByTime(500))
    expect(seen).toHaveBeenCalledOnce()
  })

  it('nor while nobody is in front of the screen', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + THERE_MS)
    scroll(true)
    act(() => void vi.advanceTimersByTime(1000))
    expect(seen).not.toHaveBeenCalled()
    now.mockRestore()
    act(() => void vi.advanceTimersByTime(500))
    expect(seen).toHaveBeenCalledOnce()
  })

  it('nor once they were scrolled away before that', () => {
    over = document.body
    scroll(true)
    scroll(false)
    over = null
    act(() => void vi.advanceTimersByTime(5000))
    expect(seen).not.toHaveBeenCalled()
  })
})
