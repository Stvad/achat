import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {standIn} from '@/chat/chat.testing'
import {fuzz} from '@/fuzz.testing'
import {createAddresses} from './addresses.testing'
import type {Layers} from './extensions/layers'
import {leaveSide, wayBack} from './leave'
import {keepBeside} from './leftBeside'
import {aroundHref, arrivedHref, goInstead, hasComeBack, panelHref, readRoute, roomHref, roomListHref, routeNow, screenHref, threadHref} from './route'

const window_ = vi.hoisted(() => ({isWide: true, listeners: new Set<() => void>()}))
vi.mock('./beside', () => ({hasRoomBeside: () => window_.isWide, watchRoomBeside: (listener: () => void) => (window_.listeners.add(listener), () => window_.listeners.delete(listener))}))

const ROOMS = ['!a:x', '!b:x', '!c:x']
const room = fc.constantFrom(...ROOMS)
const step = fc.oneof(
  {weight: 4, arbitrary: fc.record({do: fc.constant('link' as const), room})},
  {weight: 2, arbitrary: fc.record({do: fc.constant('notification' as const), room, isEarly: fc.boolean()})},
  {weight: 3, arbitrary: fc.record({do: fc.constant('thread' as const), id: fc.constantFrom('$1', '$2')})},
  {weight: 3, arbitrary: fc.record({do: fc.constant('page' as const), id: fc.constantFrom('about', 'photo')})},
  {weight: 2, arbitrary: fc.record({do: fc.constantFrom('close' as const, 'closeAll' as const)})},
  {weight: 2, arbitrary: fc.record({do: fc.constant('back' as const)})},
  {weight: 1, arbitrary: fc.record({do: fc.constantFrom('older' as const, 'screen' as const, 'resize' as const, 'restart' as const)})},
)

const addresses = createAddresses()
const layers = {read: () => [{id: 'about', beside: true}, {id: 'photo'}]} as unknown as Layers
const chat = standIn({room: () => ({invited: false}), threads: {in: () => standIn({messages: () => []})}})
/** The address without the older place, which isn't beside the conversation. */
const now = () => aroundHref(location.hash, null)

fuzz('each conversation has beside it what it had when somebody left it, and each step back leads to what was there', 150, fc.property(fc.array(step, {maxLength: 40}), steps => {
  let clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock += 1000) // no second taps
  localStorage.clear()
  window_.isWide = true
  addresses.start(roomListHref)
  const start = () => keepBeside({chat, layers, userId: '@me:x'})
  let end = start()
  /** What each conversation had last in a wide window, unless a page covered it. */
  const had = new Map<string, string>()
  const look = () => {
    const {roomId, panel} = routeNow()
    if (roomId !== null && window_.isWide && panel !== 'photo') had.set(roomId, now())
  }
  for (const one of steps) {
    const [{roomId, threadId, around, panel}, before] = [routeNow(), addresses.all()]
    const isIn = roomId !== null
    if (one.do === 'link') {
      addresses.open(roomHref(one.room))
      const isComing = roomId !== one.room
      expect(now()).toBe(isComing && window_.isWide ? had.get(one.room) ?? roomHref(one.room) : roomHref(one.room))
      if (isComing) expect(addresses.all(), 'one entry for one link').toEqual([...before, location.hash])
    } else if (one.do === 'notification') {
      addresses.open(arrivedHref(one.room, '$m'), one.isEarly)
      goInstead(roomHref(one.room))
      const left = roomId !== one.room && window_.isWide ? had.get(one.room) : undefined
      expect([now(), hasComeBack()]).toEqual([left ?? roomHref(one.room), left !== undefined && left !== roomHref(one.room)])
      expect(addresses.all()).toEqual([...before, location.hash])
    } else if (one.do === 'thread' && isIn) addresses.open(threadHref(roomId, one.id))
    else if (one.do === 'page' && isIn) addresses.open(panelHref(roomId, one.id, undefined, threadId))
    else if (one.do === 'older' && isIn) addresses.open(aroundHref(location.hash, '$old'))
    else if (one.do === 'screen') addresses.open(screenHref('settings'))
    else if (one.do === 'closeAll' && isIn) {
      leaveSide()
      expect(addresses.all().length).toBeLessThanOrEqual(before.length)
    } else if (one.do === 'close' && isIn && (panel ?? threadId) !== null) {
      const way = wayBack(roomId, threadId, around)
      /** Under the page is a thread that only came back. It would cover the conversation now. */
      const wasUnused = !window_.isWide && (hasComeBack() || addresses.isBackUnder())
      void (panel === null ? way.fromThread() : way.fromPanel())
      expect(readRoute(location.hash)).toMatchObject(panel === null ? {roomId, threadId: null} : {roomId, threadId: wasUnused ? null : threadId, panel: null}) // a thread can lead back to the page it was opened from
      expect(addresses.all().length).toBeLessThanOrEqual(before.length)
    } else if (one.do === 'back' && before.length > 1) {
      addresses.back()
      const [last, ...others] = addresses.all().toReversed()
      expect(others.toReversed()).toEqual(before.slice(0, -2))
      if (window_.isWide || (readRoute(last).panel ?? readRoute(last).threadId) !== null) expect(last).toBe(before.at(-2))
    } else if (one.do === 'resize') {
      window_.isWide = !window_.isWide
      window_.listeners.forEach(listener => listener())
      if (window_.isWide && isIn && (panel ?? threadId) === null) expect(now()).toBe(had.get(roomId) ?? roomHref(roomId))
    } else if (one.do === 'restart') {
      end()
      addresses.start(roomListHref)
      end = start()
    }
    look()
    expect(!window_.isWide && hasComeBack(), 'nothing that came back covers a conversation').toBe(false)
  }
  end()
}))
