import fc from 'fast-check'
import {expect} from 'vitest'
import {createDevice} from '@/chat/drafts.testing'
import {fuzz} from '@/fuzz.testing'
import {createUnsentCode} from './unsent'

const wait = (times: number) => Array.from({length: times}).reduce<Promise<unknown>>(before => before.then(() => new Promise(resolve => setImmediate(resolve))), Promise.resolve())
const long = (n: number) => ({source: `${n} ${'x'.repeat(60_000)}`, replacing: n})
const step = fc.oneof(
  fc.record({act: fc.constantFrom('long' as const, 'short' as const), n: fc.nat(9)}), fc.record({act: fc.constant('none' as const)}), fc.record({act: fc.constant('wait' as const), times: fc.integer({min: 1, max: 4})}),
)

fuzz('keeps what was written last, whatever came before it and however slow the device is, and nothing else', 200, fc.asyncProperty(fc.array(step, {maxLength: 12}), fc.array(fc.nat(3), {minLength: 1, maxLength: 6}), fc.boolean(), async (steps, delays, isCutOff) => {
  const device = createDevice()
  const drafts = device.reopen()
  const {keep} = drafts.files
  let nth = 0
  drafts.files.keep = async (...given) => {
    await wait(delays[nth++ % delays.length])
    return keep(...given)
  }
  const unsent = createUnsentCode(drafts)
  const saved: unknown[] = [undefined]
  for (const one of steps) {
    if (one.act === 'wait') await wait(one.times)
    else {
      const value = one.act === 'none' ? null : one.act === 'long' ? long(one.n) : {source: `${one.n}`, replacing: one.n}
      saved.push(value ?? undefined)
      unsent.save('own', value)
    }
    expect(unsent.now('own'), 'in this page at once').toEqual(saved.at(-1))
  }
  if (!isCutOff) await wait(40)
  const last = saved.at(-1) as {source: string} | undefined
  const after = device.reopen()
  const found = await createUnsentCode(after).fetch('own')
  expect(saved, 'or something from before, but never a piece of it').toContainEqual(found)
  if (isCutOff) return
  expect(found).toEqual(saved.at(-1))
  expect((await after.files.all('extension-code')).length, 'nothing is left over').toBe(last && last.source.length > 50_000 ? 1 : 0)
}))
