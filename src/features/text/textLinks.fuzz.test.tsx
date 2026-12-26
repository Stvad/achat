import fc from 'fast-check'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {ISSUE} from '../issueLinks/repository'
import {linkWords} from './textLinks'

vi.mock('@/app/context', () => ({}))
const ISSUES = 'https://github.com/a/b/issues/'
const piece = fc.oneof(fc.constantFrom('#1', '#23', '#', ' ', '\n', '(', '.', '/', 'é', 'T-1', 'T-../x', '<b>', '&', '"', '\u{1F600}'), fc.string({maxLength: 4}))

fuzz('making links changes no word, and leads nowhere else', 500, fc.property(fc.array(piece, {maxLength: 12}).map(all => all.join('')), text => {
  // As the browser's parser would have read it already.
  const clean = text.replace(/[\0\r]/g, '')
  const {body} = new DOMParser().parseFromString(`<p>${renderToStaticMarkup(<>{linkWords(clean, [{pattern: ISSUE, address: ISSUES}, {pattern: /T-(\S+)/g, address: 'https://x.org/t/'}])}</>)}</p>`, 'text/html')
  expect(body.textContent).toBe(clean)
  for (const link of body.querySelectorAll('a')) expect(link.getAttribute('href')).toMatch(/^https:\/\/(github\.com\/a\/b\/issues\/[1-9]\d*|x\.org\/t\/[^/?#]+)$/)
}))
