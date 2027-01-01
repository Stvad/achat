import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {keepVerificationOrder} from './verificationOrder'

/** In the order that they have to keep. */
const KINDS = ['m.key.verification.mac', 'm.key.verification.done', 'm.secret.request'] as const
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

const steps = fc.array(fc.oneof(
  fc.record({begin: fc.integer({min: 0, max: 2})}),
  fc.record({answer: fc.nat({max: 9}), isLost: fc.boolean()}),
), {maxLength: 25})

fuzz('sends the end of a comparison after its confirmation, and asks for keys after both, whatever is answered when', 300, fc.asyncProperty(steps, async all => {
  const open: {nth: number; end: (isLost: boolean) => void}[] = []
  const [kinds, sent, over]: [number[], number[], Set<number>] = [[], [], new Set()]
  const ask = keepVerificationOrder(input => {
    const nth = Number((input as string).split('/').at(-1))
    for (let earlier = 0; earlier < nth; earlier++) if (kinds[earlier]! < kinds[nth]!) expect(over.has(earlier), `${nth} overtook ${earlier}`).toBe(true)
    sent.push(nth)
    return new Promise((resolve, reject) => open.push({nth, end: isLost => {
      over.add(nth)
      if (isLost) reject(new TypeError('offline'))
      else resolve(new Response('{}'))
    }}))
  })
  const problems: unknown[] = []
  const answer = (which: number, isLost: boolean) => open.splice(which % Math.max(1, open.length), 1).forEach(({end}) => end(isLost))
  for (const step of all) {
    if ('begin' in step) {
      const nth = kinds.push(step.begin) - 1
      void ask(`https://x.org/_matrix/client/v3/sendToDevice/${KINDS[step.begin]}/${nth}`).catch((error: unknown) => { if (!(error instanceof TypeError)) problems.push(error) })
    } else answer(step.answer, step.isLost)
    await settle()
  }
  while (open.length) {
    answer(0, false)
    await settle()
  }
  expect(problems).toEqual([])
  expect(sent.toSorted((a, b) => a - b), 'each goes out once').toEqual(kinds.map((_, nth) => nth))
}))
