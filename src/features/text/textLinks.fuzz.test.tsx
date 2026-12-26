import fc from 'fast-check'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {Formatted, Plain} from './Formatted'
import {linksFor} from './textLinks'

vi.mock('@/app/context', () => ({useChat: () => ({people: {me: '@me:x.org'}})}))
const place = fc.integer({min: -2, max: 24})
const found = fc.array(fc.record({start: place, end: place, href: fc.oneof(fc.webUrl(), fc.constantFrom('https://x.org/', 'javascript:alert(1)', '', 'mailto:a@b.c'))}), {maxLength: 6})
const text = fc.string({unit: fc.constantFrom('a', '#', '1', ' ', '\n', '<', '&', '"', '\u{1F600}'), maxLength: 20})

type Links = {start: number; end: number; href: string}[]
const findAll = (all: Links[]) => (line: string) => linksFor(line, all.map((links, i) => ({id: String(i), find: () => links})))
const read = (html: string) => new DOMParser().parseFromString(html, 'text/html').body

fuzz('whatever an extension finds, no word changes, and links lead only to web addresses', 500, fc.property(text, fc.array(found, {maxLength: 3}), (words, all) => {
  const drawn = renderToStaticMarkup(<Plain text={words} find={findAll(all)} />)
  const body = read(`<p>${drawn}</p>`)
  expect(body.textContent).toBe(words)
  for (const link of body.querySelectorAll('a')) expect(link.getAttribute('href')).toMatch(/^https?:\/\//)
}))

const html = fc.array(fc.constantFrom('<b>', '</b>', '<i>', '</i>', '<p>', '</p>', '<br>', '<code>', '</code>', 'a', '#1', ' ', '&amp;', '<ul><li>', '</ul>'), {maxLength: 14}).map(pieces => pieces.join(''))

fuzz('or in what formatting', 500, fc.property(html, fc.array(found, {maxLength: 3}), (message, all) => {
  const drawn = read(renderToStaticMarkup(<Formatted html={message} find={findAll(all)} />))
  expect(drawn.textContent).toBe(read(message).textContent)
  expect(drawn.querySelector('code a')).toBeNull()
}))
