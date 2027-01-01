import {expect, it} from 'vitest'
import {isTooSoon, settle} from './settled'

// Apart from settled.test.tsx, whose clock is faked: real timers can come a little early.
it('takes presses as soon as it says so', async () => {
  const turn = () => new Promise(resolve => setImmediate(resolve))
  const dropped = await Promise.all(Array.from({length: 40}, async (_, i) => {
    for (let waited = 0; waited < i * 50; waited++) await turn()
    const holder = document.createElement('div')
    settle(holder)
    while (holder.hasAttribute('data-settling')) await turn()
    return isTooSoon(holder, new Event('click'))
  }))
  expect(dropped.filter(Boolean)).toEqual([])
})
