// @vitest-environment node
import {describe, expect, it} from 'vitest'
import {runCrowd, withSecondTry} from './crowd.mjs'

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

describe('a second try', () => {
  /** Runs jobs in order. Each is given what comes of its tries. */
  const tryAll = async jobs => {
    const [tries, noted] = [[], []]
    const attempt = withSecondTry(async ({name, passes}) => {
      tries.push(name)
      return passes[tries.filter(other => other === name).length - 1]
    }, ({name}) => noted.push(name))
    const results = []
    for (const job of jobs) results.push(await attempt(job))
    return {results, tries, noted}
  }

  it('lets a job pass that failed once, and says so', async () => {
    expect(await tryAll([{name: 'a', passes: [true]}, {name: 'b', passes: [false, true]}]))
      .toEqual({results: [true, true], tries: ['a', 'b', 'b'], noted: ['b']})
  })

  it('fails a job that fails twice', async () => {
    expect(await tryAll([{name: 'a', passes: [false, false, true]}])).toEqual({results: [false], tries: ['a', 'a'], noted: []})
  })

  it('is for one job only, because a change that breaks something breaks more', async () => {
    expect(await tryAll([{name: 'a', passes: [false, true]}, {name: 'b', passes: [false, true]}]))
      .toEqual({results: [true, false], tries: ['a', 'a', 'b'], noted: ['a']})
  })
})
