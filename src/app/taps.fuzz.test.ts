import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {goWhereTapped, readRoute, roomHref, threadHref} from './route'
import {followNotificationTaps} from './taps'

vi.mock('./route', async original => {
  const route = await original<typeof import('./route')>()
  return {...route, goWhereTapped: vi.fn(route.goWhereTapped)}
})

const [ROOM, THREAD] = ['!a:x', '$t']
const places = fc.constantFrom(roomHref(ROOM), threadHref(ROOM, THREAD), roomHref('!b:x'))
const wheres = fc.constantFrom({arrived: '$e'}, {arrived: '$e', inThread: THREAD}, {atMessage: '$m'}, {arrived: '$e', inThread: null, toWrite: true}, {arrived: '$e', toWrite: true}, {arrived: '$e', inThread: THREAD, toWrite: true})

fuzz('follows each tap once, and ends with the last one it heard of, wherever it was and whatever it missed', 200, fc.property(
  places,
  fc.array(fc.oneof(
    // The service worker sends both right after one another. A page can begin to listen in between, or go away.
    fc.record({act: fc.constant('tap' as const), where: wheres, hears: fc.constantFrom('both', 'the first', 'the second', 'neither')}),
    fc.record({act: fc.constant('draw' as const)}),
    fc.record({act: fc.constant('goes on' as const), to: places}),
    fc.record({act: fc.constantFrom('hide' as const, 'show' as const)}),
  ), {maxLength: 12}),
  (from, steps) => {
    let [frames, visibilityState, now]: [(() => void)[], string, number] = [[], 'visible', 1000]
    const worker = new EventTarget()
    vi.stubGlobal('navigator', {serviceWorker: worker})
    vi.stubGlobal('requestAnimationFrame', (frame: () => void) => frames.push(frame))
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState as DocumentVisibilityState)
    try {
      location.hash = from
      followNotificationTaps()
      vi.mocked(goWhereTapped).mockClear()
      const followed = () => vi.mocked(goWhereTapped).mock.calls.map(([{at}]) => at as number)
      const tell = (data: object, ports: object[] = []) => worker.dispatchEvent(Object.assign(new Event('message'), {data, ports}))
      const draw = () => { for (let i = 0; i < 4; i++) frames.splice(0).forEach(frame => frame()) }
      const heard: number[] = []
      for (const step of [...steps, {act: 'show' as const}, {act: 'draw' as const}]) {
        now++
        if (step.act === 'hide' || step.act === 'show') visibilityState = step.act === 'hide' ? 'hidden' : 'visible'
        if (step.act === 'draw') draw()
        if (step.act === 'goes on') {
          draw() // nobody can go anywhere in a page that hasn't drawn anything
          if (visibilityState === 'visible') location.hash = step.to
        }
        if (step.act !== 'tap') continue
        const to = {openRoom: ROOM, ...step.where, at: now}
        if (step.hears !== 'neither') heard.push(now)
        if (step.hears === 'both' || step.hears === 'the first') tell(to)
        if (step.hears === 'both' || step.hears === 'the second') tell({isSeen: true, mayGo: true, to, at: now}, [{postMessage: () => {}}])
      }
      expect(followed(), 'none twice, and none after a later one').toEqual([...new Set(followed())].sort((a, b) => a - b))
      expect(followed().at(-1)).toBe(heard.at(-1))
      const last = steps.at(-1)
      if (last?.act === 'tap' && last.hears !== 'neither') expect(readRoute(location.hash).roomId).toBe(ROOM)
    } finally {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  }))
