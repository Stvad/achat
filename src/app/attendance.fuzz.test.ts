import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'

const act = <A extends string>(...acts: A[]) => fc.record({act: fc.constantFrom(...acts)})
const steps = fc.oneof(
  act('press', 'mouse', 'mouse', 'draw', 'draw', 'hide', 'show', 'turn away', 'leave from a frame', 'turn back', 'turn back', 'into a frame'),
  fc.record({act: fc.constantFrom('goes on', 'ends'), which: fc.nat(1)}),
  fc.record({act: fc.constant('wait'), ms: fc.oneof(fc.nat(200), fc.nat(40_000))}),
)

fuzz('knows who is there in any order of leaving, coming back, doing something and following something, and tells of it', 300, fc.asyncProperty(fc.array(steps, {maxLength: 25}), async all => {
  vi.useFakeTimers()
  vi.resetModules()
  let [visibilityState, hasFocus, x] = ['visible', true, 0]
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState as DocumentVisibilityState)
  vi.spyOn(document, 'hasFocus').mockImplementation(() => hasFocus)
  const frames: (() => void)[] = []
  vi.stubGlobal('requestAnimationFrame', (frame: () => void) => frames.push(frame))
  const {createStay, isSomebodyThere, THERE_MS, watchAttendance} = await import('./attendance')
  const pass = (ms: number) => vi.advanceTimersByTime(ms)
  const draw = () => { for (let i = 0; i < 2; i++) frames.splice(0).forEach(frame => frame()) }
  try {
    const stays = [createStay(), createStay()]
    const going = [false, false]
    let told = false
    const stop = watchAttendance(() => { told = isSomebodyThere() })
    const move = () => void dispatchEvent(new PointerEvent('pointermove', {screenX: ++x, screenY: 0}))
    move()
    draw()
    /** When they last did something or stopped following something, as long as they haven't left since. */
    let here: number | null = Date.now()
    /** Came back, and nothing was drawn since. */
    let isComing = false
    for (const step of all) {
      const isInFront = () => visibilityState === 'visible' && hasFocus
      if (step.act === 'press' && visibilityState === 'visible') {
        // It brings the window to the front first.
        if (!hasFocus) {
          hasFocus = isComing = true
          dispatchEvent(new Event('focus'))
        }
        dispatchEvent(new Event('pointerdown'))
        here = Date.now()
      }
      if (step.act === 'mouse') {
        move()
        if (isInFront()) here = Date.now()
      }
      if (step.act === (visibilityState === 'visible' ? 'hide' : 'show')) {
        visibilityState = step.act === 'hide' ? 'hidden' : 'visible'
        document.dispatchEvent(new Event('visibilitychange'))
        isComing = step.act === 'show'
        if (!isComing) here = null
      }
      if (step.act === 'turn away' && hasFocus) {
        hasFocus = false
        dispatchEvent(new Event('blur'))
        here = null
      }
      // No event says so, but something comes, and it's asked who is there.
      if (step.act === 'leave from a frame' && hasFocus) {
        hasFocus = false
        here = null
        told = isSomebodyThere()
      }
      if (step.act === 'turn back' && !hasFocus) {
        hasFocus = isComing = true
        dispatchEvent(new Event('focus'))
      }
      if (step.act === 'into a frame' && hasFocus) dispatchEvent(new Event('blur'))
      if ('which' in step) {
        const wasFollowing = here !== null && going.includes(true)
        const begins = step.act === 'goes on' && !going[step.which]
        going[step.which] = step.act === 'goes on'
        stays[step.which](going[step.which])
        if (isInFront() && (begins || wasFollowing)) here = Date.now()
      }
      if ('ms' in step) pass(step.ms)
      if (step.act === 'draw') {
        draw()
        if (isComing && isInFront()) here = Date.now()
        if (isInFront()) isComing = false
      }
      if (here !== null && going.includes(true)) here = Date.now()
      const ago = here === null ? Infinity : Date.now() - here
      expect(isSomebodyThere(), `after “${step.act}”`).toBe(ago < THERE_MS)
      expect(told, `what was told after “${step.act}”`).toBe(isSomebodyThere())
    }
    stop()
  } finally {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}))
