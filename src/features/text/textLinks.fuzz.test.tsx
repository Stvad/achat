import fc from 'fast-check'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {linkWords} from './textLinks'

vi.mock('@/app/context', () => ({}))
const place = fc.integer({min: -2, max: 24})
const found = fc.array(fc.record({start: place, end: place, href: fc.oneof(fc.webUrl(), fc.constantFrom('https://x.org/', 'javascript:alert(1)', '', 'mailto:a@b.c'))}), {maxLength: 6})
const text = fc.string({unit: fc.constantFrom('a', '#', '1', ' ', '\n', '<', '&', '"', '\u{1F600}'), maxLength: 20})

fuzz('whatever an extension finds, no word changes, and links lead only to web addresses', 500, fc.property(text, fc.array(found, {maxLength: 3}), (words, all) => {
  const drawn = renderToStaticMarkup(<>{linkWords(words, all.map((links, i) => ({id: String(i), find: () => links})))}</>)
  const {body} = new DOMParser().parseFromString(`<p>${drawn}</p>`, 'text/html')
  expect(body.textContent).toBe(words)
  for (const link of body.querySelectorAll('a')) expect(link.getAttribute('href')).toMatch(/^https?:\/\//)
}))
