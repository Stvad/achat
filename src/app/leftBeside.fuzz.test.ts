import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {standIn} from '@/chat/chat.testing'
import {fuzz} from '@/fuzz.testing'
import {createAddresses} from './addresses.testing'
import type {Layers} from './extensions/layers'
import {leaveSide, leaveTo, wayBack} from './leave'
import {keepBeside} from './leftBeside'
import {arrivedHref, besideHref, besideMessageHref, goInstead, hasBeside, hasComeBack, hrefBehind, hrefNow, hrefShown, messageHref, openExactly, panelHref, readRoute, roomHref, roomListHref, routeNow, screenHref, threadHref, aroundHref} from './route'

const window_ = vi.hoisted(() => ({isWide: true, listeners: new Set<() => void>()}))
vi.mock('./beside', () => ({hasRoomBeside: () => window_.isWide, watchRoomBeside: (listener: () => void) => (window_.listeners.add(listener), () => window_.listeners.delete(listener))}))

const ROOMS = ['!a:x', '!b:x', '!c:x']
const room = fc.constantFrom(...ROOMS)
const step = fc.oneof(
  {weight: 4, arbitrary: fc.record({do: fc.constant('link' as const), room})},
  {weight: 2, arbitrary: fc.record({do: fc.constant('notification' as const), room, isEarly: fc.boolean()})},
  {weight: 3, arbitrary: fc.record({do: fc.constant('thread' as const), id: fc.constantFrom('$1', '$2')})},
  {weight: 3, arbitrary: fc.record({do: fc.constant('page' as const), id: fc.constantFrom('about', 'photo')})},
  {weight: 4, arbitrary: fc.record({do: fc.constant('message' as const), id: fc.constantFrom('$m', '$n'), threadId: fc.constantFrom(null, null, '$1', '$2'), isLink: fc.boolean()})},
  {weight: 2, arbitrary: fc.record({do: fc.constantFrom('close' as const, 'closeAll' as const)})},
  {weight: 2, arbitrary: fc.record({do: fc.constant('back' as const)})},
  {weight: 1, arbitrary: fc.record({do: fc.constantFrom('older' as const, 'screen' as const, 'resize' as const, 'restart' as const)})},
)

const addresses = createAddresses()
const layers = {read: () => [{id: 'about', beside: true}, {id: 'photo'}]} as unknown as Layers
const chat = standIn({room: () => ({invited: false}), threads: {in: () => standIn({messages: () => []})}})
/** Without what the conversation itself shows. */
const now = () => besideHref(location.hash)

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
    const {roomId, panel} = readRoute(hrefShown())
    if (roomId !== null && window_.isWide && panel !== 'photo') had.set(roomId, besideHref(hrefShown()))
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
      /** A photo that opened while there was no space has nothing under it. */
      const isAlone = roomId === one.room && panel === 'photo' && hrefBehind() === null
      addresses.open(arrivedHref(one.room, '$m'), one.isEarly)
      goInstead(roomHref(one.room))
      const left = window_.isWide && !isAlone ? had.get(one.room) : undefined
      expect(now()).toBe(left ?? roomHref(one.room))
      if (roomId !== one.room) expect(hasComeBack()).toBe(left !== undefined && left !== roomHref(one.room))
      expect(addresses.all()).toEqual([...before, location.hash])
    } else if (one.do === 'thread' && isIn) addresses.open(threadHref(roomId, one.id))
    else if (one.do === 'page' && isIn) {
      const was = now()
      addresses.open(panelHref(roomId, one.id, undefined, threadId))
      if (window_.isWide && one.id === 'photo' && panel !== 'photo' && hasBeside(readRoute(was))) expect(besideHref(hrefShown()), 'it’s still there under a photo').toBe(was)
    } else if (one.do === 'message' && isIn && hasBeside(readRoute(hrefShown()))) {
      // As `useJump` does it.
      const shown = readRoute(hrefShown())
      if (one.isLink) addresses.open(messageHref(roomId, one.id))
      const to = besideMessageHref(hrefShown(), {eventId: one.id, threadId: one.threadId, around: shown.around, isLink: one.isLink})
      if (one.isLink) leaveTo(to)
      else if (to !== hrefNow()) openExactly(to)
      const after = routeNow()
      expect(location.hash).toBe(to)
      if (one.isLink || one.threadId === null) expect([after.panel, after.argument], 'the page stays').toEqual([shown.panel, shown.argument])
      if (one.threadId === null && !shown.isThreadInstead) expect(after.threadId, 'and so does the thread').toBe(shown.threadId)
      if (one.threadId !== null) expect([after.threadId, after.isThreadInstead || after.panel === null], 'and a thread that’s asked for is in sight').toEqual([one.threadId, true])
      expect(addresses.all().length - before.length, 'one step at most').toBeLessThanOrEqual(1)
      const all = addresses.all()
      if (all.length > before.length) expect(all.at(-1), 'and none that leads nowhere').not.toBe(all.at(-2))
    }
    else if (one.do === 'older' && isIn) addresses.open(aroundHref(location.hash, '$old'))
    else if (one.do === 'screen') addresses.open(screenHref('settings'))
    else if (one.do === 'closeAll' && isIn) {
      leaveSide()
      expect(addresses.all().length).toBeLessThanOrEqual(before.length)
    } else if (one.do === 'close' && isIn && (panel ?? threadId) !== null) {
      const way = wayBack(roomId, threadId, around)
      /** Under the page is a thread that only came back. It would cover the conversation now. */
      const [wasUnused, isBackUnder] = [hasComeBack(), addresses.isBackUnder()]
      const behind = hrefBehind()
      void (panel === null ? way.fromThread() : way.fromPanel())
      const isUnused = !window_.isWide && (wasUnused || (isBackUnder && addresses.all().length < before.length))
      if (behind !== null && window_.isWide) expect(location.hash, 'all that was under a photo is as it was').toBe(behind)
      else expect(readRoute(location.hash)).toMatchObject(panel === null ? {roomId, threadId: null} : {roomId, threadId: isUnused ? null : threadId, panel: null}) // a thread can lead back to the page it was opened from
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
