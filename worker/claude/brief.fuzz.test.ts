// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createWorld, FRIEND, OWNER, STRANGER} from './world.testing'

const text = fc.tuple(fc.constantFrom('a', '"', '<', '\n', 'あ', '🍄', '<li>x</li>\n'), fc.oneof(fc.nat(300), fc.nat(20_000))).map(([part, length]) => part.repeat(length / part.length))
const step = fc.record({who: fc.constantFrom('session', OWNER, FRIEND, STRANGER), text})

fuzz('a session starts with what Anthropic takes, with the latest words of the asker, and with whose words are whose', 40, fc.asyncProperty(text, fc.array(step, {maxLength: 6}), text, async (first, steps, last) => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const world = createWorld()
    vi.stubGlobal('fetch', world.fakeFetch)
    const {id} = await world.write(OWNER, `@Claude do it ${first}`)
    const inThread = {'m.relates_to': {rel_type: 'm.thread', event_id: id}}
    for (const [i, {who, text: words}] of steps.entries()) {
      vi.setSystemTime(Date.now() + 1000)
      if (who === 'session') await world.session({said: {id: `n${i}`, text: `says ${words}`}})
      else await world.write(who, `${who} says ${words}`, inThread)
    }
    vi.setSystemTime(Date.now() + 1000)
    await world.write(OWNER, 'be careful', inThread)
    await world.session({state: 'leaving', seen: 99})
    vi.setSystemTime(Date.now() + 1000)
    await world.write(OWNER, `@Claude go on ${last}`, inThread)
    const brief = world.briefs.at(-1)!
    expect(world.briefs).toHaveLength(2)
    expect(JSON.stringify(brief, null, 2).replaceAll('<', '\\u003c').length).toBeLessThanOrEqual(65_536)
    expect(brief.request).toMatch(/^@Claude go on/)
    const [{said_since: said}] = brief.earlier_requests_in_this_thread as {said_since: {who: string; text: string}[]}[]
    expect(said.at(-1)).toMatchObject({who: 'they', text: 'be careful'})
    for (const {text: words} of said) if (/@(friend|stranger)\S* says/.test(words.slice(0, 80))) expect(words).toMatch(/^\(by somebody else/)
  } finally {
    vi.useRealTimers()
  }
}))
