// @vitest-environment node
import {expect, it, vi} from 'vitest'
import {delayFor, lateHere, withLateness} from './browser/lateness.mjs'

// A faked clock doesn't reach this one by itself, and the delays would be real.
vi.mock('node:timers/promises', () => ({setTimeout: ms => new Promise(resolve => { setTimeout(resolve, ms) })}))

const noted = async (seed, ask) => {
  const notes = []
  vi.useFakeTimers()
  try {
    const done = withLateness(seed, (_, text) => notes.push(text), async () => {
      const late = lateHere()
      for (let i = 0; i < 40; i++) await late('device 1', 'answer', ...ask(i))
    })
    await vi.runAllTimersAsync()
    await done
  } finally {
    vi.useRealTimers()
  }
  return notes
}
const send = room => ['PUT', `/_matrix/client/v3/rooms/!${room}:localhost/send/m.reaction/m${room}77?x=${room}`]

it('holds back most of it not at all, some for a while, and never for long', () => {
  const all = Array.from({length: 10_000}, (_, i) => delayFor(`test ${i}`))
  const part = is => all.filter(is).length / all.length
  expect(part(ms => ms === 0)).toBeGreaterThan(0.5)
  expect(part(ms => ms > 0 && ms <= 150)).toBeGreaterThan(0.25)
  expect(part(ms => ms > 1000)).toBeGreaterThan(0.02)
  expect(Math.max(...all)).toBeLessThanOrEqual(3000)
})

it('does the same for the same seed, although all ids are others', async () => {
  const first = await noted('7', i => send(`abc${i}`))
  expect(first.length).toBeGreaterThan(5)
  expect(first[0]).toMatch(/^answer held back for \d+ ms: PUT .*\/send\/m\.reaction$/)
  expect(await noted('7', i => send(`XyZ${i * 31}`))).toEqual(first)
  expect(await noted('8', i => send(`abc${i}`))).not.toEqual(first)
})

it('holds nothing back outside of it', () => {
  expect(lateHere()('device 1', 'answer', ...send('a'))).toBeUndefined()
})
