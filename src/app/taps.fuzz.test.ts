import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {goWhereTapped, roomHref, tappedHref, threadHref} from './route'
import {followNotificationTaps} from './taps'

vi.mock('./route', async original => {
  const route = await original<typeof import('./route')>()
  return {...route, goWhereTapped: vi.fn(route.goWhereTapped)}
})

const [ROOM, THREAD] = ['!a:x', '$t']
const places = fc.constantFrom(roomHref(ROOM), threadHref(ROOM, THREAD), roomHref('!b:x'))
const wheres = fc.constantFrom({arrived: '$e'}, {arrived: '$e', inThread: THREAD}, {atMessage: '$m'}, {arrived: '$e', inThread: null, toWrite: true}, {arrived: '$e', toWrite: true})
/** What the page hears of a tap. Usually both, right after one another, but it can begin to listen in between, or be another window than the one it was for. */
const WAYS = {both: ['word', 'question'], turned: ['question', 'word'], word: ['word'], question: ['question'], nothing: [], beside: ['question beside']}
const taps = fc.record({act: fc.constant('tap' as const), where: wheres, hears: fc.constantFrom(...Object.keys(WAYS) as (keyof typeof WAYS)[])})

fuzz('follows each tap once, and ends with the last one it heard of, wherever it was and whatever it missed', 2000, fc.property(
  fc.option(fc.record({where: wheres, meanwhile: fc.nat(2)}), {nil: null}),
  places,
  fc.array(fc.oneof(taps, fc.record({act: fc.constant('draw' as const)}), fc.record({act: fc.constant('goes on' as const), to: places}), fc.record({act: fc.constantFrom('hide' as const, 'show' as const)})), {maxLength: 12}),
  (openedBy, place, steps) => {
    const frames: (() => void)[] = []
    /** A page that a tap opened begins a while after it, and `meanwhile` there can have been others. */
    let [visibilityState, now] = ['visible', openedBy ? 1002 : 2000]
    const worker = new EventTarget()
    vi.stubGlobal('navigator', {serviceWorker: worker})
    vi.stubGlobal('requestAnimationFrame', (frame: () => void) => frames.push(frame))
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState as DocumentVisibilityState)
    try {
      const tapOf = (where: object, at: number) => ({openRoom: ROOM, ...where, at, address: `/${tappedHref({openRoom: ROOM, ...where})}`})
      const opener = openedBy && tapOf(openedBy.where, 999)
      const beganWith = opener ? tappedHref(opener)! : place
      location.hash = beganWith
      followNotificationTaps()
      vi.mocked(goWhereTapped).mockClear()
      const tell = (data: object, ports: object[] = []) => worker.dispatchEvent(Object.assign(new Event('message'), {data, ports}))
      const hear = (to: ReturnType<typeof tapOf>, way: string) => (way === 'word' ? tell(to) : tell({isSeen: true, mayGo: way === 'question', to, at: to.at}, [{postMessage: () => {}}]))
      const heard: ReturnType<typeof tapOf>[] = []
      if (opener) hear(opener, 'question')
      let isEarly = openedBy?.meanwhile ?? 0
      for (const step of [...steps, {act: 'show' as const}, {act: 'draw' as const}]) {
        if (step.act === 'hide' || step.act === 'show') visibilityState = step.act === 'hide' ? 'hidden' : 'visible'
        if (step.act === 'draw') for (let i = 0; i < 4; i++) frames.splice(0).forEach(frame => frame())
        if (step.act === 'goes on' && visibilityState === 'visible') location.hash = step.to
        if (step.act !== 'tap') continue
        const to = tapOf(step.where, isEarly > 0 ? 1002 - isEarly-- : now = Math.max(now, 2000) + 1)
        WAYS[step.hears].forEach(way => hear(to, way))
        if (!['nothing', 'beside'].includes(step.hears)) heard.push(to)
      }
      const followed = vi.mocked(goWhereTapped).mock.calls.map(([{at}]) => at as number)
      expect(followed, 'none twice, none after a later one, and not the one that opened it').toEqual([...new Set(followed)].filter(at => at !== opener?.at).sort((a, b) => a - b))
      const last = heard.at(-1)
      // The page can have begun where the last one leads, and no other has led away from there.
      if (followed.length > 0 || (last && last.address !== `/${beganWith}`)) expect(followed.at(-1)).toBe(last?.at)
    } finally {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  }))
