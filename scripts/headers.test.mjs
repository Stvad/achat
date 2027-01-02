import {expect, it} from 'vitest'
import {headersFor} from './headers.mjs'

const policyOf = path => headersFor(path)['content-security-policy']
// Written out, so that whoever changes one sees it here.
const USUAL = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; media-src blob:; font-src 'self'; manifest-src 'self'; worker-src 'self'; "
  + "connect-src 'self' https://matrix.org https://*.matrix.org; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"

it('only the worker that looks at links may ask other addresses, and it may do nothing else', () => {
  expect(policyOf('/assets/linkReader-abcd1234.js')).toBe("default-src 'none'; connect-src https:")
  for (const path of ['/', '/index.html', '/sw.js', '/start.js', '/sw/words.js', '/assets/index-abcd1234.js', '/assets/worker-abcd1234.js', '/assets/searchWorker-abcd1234.js', '/assets/linkReader', '/linkReader-abcd1234.js']) expect(policyOf(path), path).toBe(USUAL)
  for (const name of ['smallerWorker', 'colourWorker']) expect(policyOf(`/assets/${name}-abcd1234.js`)).toBe(`${USUAL}, connect-src 'none'`)
  for (const name of ['worker-entry', 'streaming-decoder.worker']) expect(policyOf(`/assets/${name}-abcd1234.js`)).toBe(`${USUAL}, connect-src 'self'`)
})

it('takes no other header away from it', () => {
  const withoutPolicy = path => Object.entries(headersFor(path)).filter(([name]) => name !== 'content-security-policy')
  const [others, usual] = ['/assets/linkReader-abcd1234.js', '/assets/index-abcd1234.js'].map(withoutPolicy)
  expect(others).toEqual(usual)
  expect(Object.fromEntries(others)).toMatchObject({'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer'})
})

it('adds up what several rules say, as Cloudflare does', () => {
  const text = '# one\n/*\n  A: 1\n  B: 2\n\n/x/*\n  A: 3\n  ! B\n/x/y\n  B: 4\n'
  expect([headersFor('/', text), headersFor('/x/', text), headersFor('/x/y', text)]).toEqual([{a: '1', b: '2'}, {a: '1, 3'}, {a: '1, 3', b: '4'}])
})
