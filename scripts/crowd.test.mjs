// @vitest-environment node
import {expect, it} from 'vitest'
import {runCrowd} from './crowd.mjs'

const crowd = async spare => {
  let [running, atOnce, looks] = [0, 0, 0]
  const job = n => async () => {
    atOnce = Math.max(atOnce, ++running)
    const end = looks + 10
    while (looks < end) await new Promise(resolve => setTimeout(resolve))
    running--
    return n
  }
  const ticking = setInterval(() => looks++)
  const results = await runCrowd(Array.from({length: 12}, (_, n) => job(n)), {least: 2, most: 5, spare, look: 1})
  clearInterval(ticking)
  return {results: results.sort((a, b) => a - b), atOnce}
}
const all = Array.from({length: 12}, (_, n) => n)

it('runs more at once while the computer has time to spare, up to a limit', async () => {
  expect(await crowd(() => 0.9)).toEqual({results: all, atOnce: 5})
})

it('goes on with a few when the computer is busy', async () => {
  expect(await crowd(() => 0)).toEqual({results: all, atOnce: 2})
})
