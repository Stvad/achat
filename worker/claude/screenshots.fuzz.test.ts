// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {inThread} from './desk'
import {createOverlap, failing, order} from './overlapping.testing'
import {createWorld, OWNER, PNG} from './world.testing'

// A session draws, shows and hands over in any order, calls cross each other, and requests fail. Whoever follows the thread
// can go by the last picture of each name, and by the words above them.

const NAMES = ['1-before.png', '2-after.png']
/** Its size tells which version a message shows. */
const drawn = (version: number) => Uint8Array.from([...PNG, ...Array<number>(version).fill(7)])
const step = fc.record({
  draws: fc.array(fc.tuple(fc.nat(NAMES.length - 1), fc.nat(2)), {maxLength: 2}),
  act: fc.constantFrom('show', 'show', 'show', 'show', 'draft', 'ready', 'stop', 'rest'),
  meanwhile: fc.constantFrom('nothing', 'nothing', 'show', 'redraw', 'redraw', 'ready', 'stop'), redrawn: fc.nat(2),
  picks: order({maxLength: 25}), trouble: fc.option(failing, {freq: 2, nil: undefined}),
})

fuzz('shows each picture as it is, not twice in a row, and never without saying that it isn’t done', 60, fc.asyncProperty(fc.array(step, {maxLength: 10}), async steps => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const world = createWorld()
  const {run} = createOverlap(world)
  try {
    const {id: thread} = await world.write(OWNER, '@Claude show the weekday')
    let [isStopped, isReady, hadTrouble, rests] = [false, false, false, 0]
    const show = () => {
      vi.setSystemTime(Date.now() + 5000) // or we don't look
      return world.session({state: 'busy', show: true})
    }
    const turn = async (draft: boolean) => {
      if (world.pull) Object.assign(world.pull, {draft})
      await (world.pull ? world.webhook('pull_request', {pull_request: {number: 12}}) : world.openPull({draft}))
    }
    const calls = {show, nothing: async () => {}, rest: async () => {}, draft: () => turn(true), ready: () => turn(false), stop: () => world.write(OWNER, 'stop', inThread(thread))}
    const isPicture = ({content}: {content: Record<string, unknown>}) => content.msgtype === 'm.image'
    for (const {draws, act, meanwhile, redrawn, picks, trouble} of steps) {
      // Longer than the homeserver remembers a transaction, but not than the session's key lasts.
      vi.setSystemTime(Date.now() + (act === 'rest' && rests++ < 2 ? 25 : 1) * 60 * 60 * 1000)
      for (const [name, version] of draws) world.screenshots[NAMES[name]] = drawn(version)
      const before = world.sent.length
      const redraw = async () => {
        await fetch('https://hs.x/_matrix/client/v3/account/whoami').catch(() => {}) // so that the case says when
        world.screenshots[NAMES[1]] = drawn(redrawn)
        await show()
      }
      // What the homeserver or GitHub wanted to say and couldn't comes again, so only our own part fails here.
      const isShowing = act === 'show'
      await run(isShowing ? [show, meanwhile === 'redraw' ? redraw : calls[meanwhile]] : [calls[act]], picks, isShowing && ['nothing', 'show'].includes(meanwhile) ? trouble : undefined)
      const posted = world.sent.slice(before)
      const log = world.sent.map(({body, content}) => (isPicture({content}) ? `${body} ${(content.info as {size: number}).size}` : body.slice(0, 60))).join('\n')
      if (isShowing && meanwhile !== 'ready' && (isStopped || isReady)) expect(posted.filter(isPicture), log).toEqual([])
      const isChanging = isShowing ? ['ready', 'stop'].includes(meanwhile) : ['ready', 'draft'].includes(act)
      const first = posted.findIndex(isPicture)
      if (!isChanging && meanwhile !== 'redraw' && first >= 0) expect(posted[first - 1]?.body, log).toContain('nothing to approve yet')
      hadTrouble ||= isShowing && (trouble !== undefined || meanwhile === 'redraw')
      isStopped ||= act === 'stop' || (isShowing && meanwhile === 'stop')
      if (['ready', 'draft'].includes(act)) isReady = act === 'ready'
      if (isShowing && meanwhile === 'ready') isReady = true
    }
    // Everything answers again, and the pull request is a draft.
    if (isStopped) return
    await turn(true)
    await show()
    const pictures = world.sent.filter(isPicture).map(({body, content}) => [body, (content.info as {size: number}).size] as const)
    for (const [name, file] of Object.entries(world.screenshots)) expect(pictures.findLast(([body]) => body === name)?.[1], JSON.stringify([name, pictures])).toBe(file.length)
    // After a failure we may not know that it had arrived, nor which of two was the last.
    if (hadTrouble) return
    for (const name of NAMES) {
      const sizes = pictures.filter(([body]) => body === name).map(([, size]) => size)
      expect(sizes.filter((size, i) => size === sizes[i - 1]), JSON.stringify([name, pictures])).toEqual([])
    }
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}))
