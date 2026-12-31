import {setTimeout as untouched} from 'node:timers'
import {promisify} from 'node:util'
import {expect, it, vi} from 'vitest'
import {followTimers} from './timers.testing'

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms)) // eslint-disable-line tests/no-waiting -- to see that something doesn't happen

it('ends the timers that are left when a test file has ended, and no others', async () => {
  const own = {setTimeout, setInterval} as unknown as Parameters<typeof followTimers>[0]
  const end = followTimers(own)
  const [soon, late, often] = [vi.fn(), vi.fn(), vi.fn()]
  own.setTimeout(soon, 0, 'given')
  await vi.waitFor(() => expect(soon).toHaveBeenCalledExactlyOnceWith('given'))
  own.setTimeout(late, 20)
  own.setInterval(often, 20)
  end()
  const after = vi.fn()
  own.setTimeout(after, 20)
  await pause(60)
  expect(after, 'from something that was still under way').not.toHaveBeenCalled()
  expect(late).not.toHaveBeenCalled()
  expect(often).not.toHaveBeenCalled()
})

it('leaves what Node has on it', async () => {
  expect(await promisify(setTimeout)(1, 'done')).toBe('done')
})

it('is there for every test file', () => {
  expect(setTimeout).not.toBe(untouched)
})
