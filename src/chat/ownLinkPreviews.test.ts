import {expect, it} from 'vitest'
import {previewParams} from './ownLinkPreviews'
import {linkIn} from './words'

it.each([
  ['look: https://example.org/a.', 'https://example.org/a'],
  ['(see https://example.org/a_(b))', 'https://example.org/a_(b)'],
  ['[words](https://example.org/a) and more', 'https://example.org/a'],
  ['**https://example.org/a**', 'https://example.org/a'],
  ['https://example.org/?q=a&b=%20c#d', 'https://example.org/?q=a&b=%20c#d'],
  ['https://one.example https://two.example', 'https://one.example'],
  ['hi https://matrix.to/#/@bea:x https://two.example', 'https://two.example'],
  ['`https://one.example` https://two.example', 'https://two.example'],
  ['```\nhttps://one.example\n```', null],
  ['> https://one.example\nhttps://two.example', 'https://two.example'],
  [' > see https://one.example', null],
  ['http://example.org and example.org', null],
  ['https:// https://?', null],
  ['no link', null],
])('finds the link to show in %j', (body, link) => {
  expect(linkIn(body)).toBe(link)
})

it('has the engine load no picture but its own', () => {
  const imageOf = (picture: string) => previewParams({url: 'https://example.org/', title: 'A post', description: '', picture}).link_previews?.[0].image
  expect(['mxc://achat.invalid/a', 'mxc://elsewhere.example/a', 'https://example.org/a.png'].map(imageOf)).toEqual(['mxc://achat.invalid/a', null, null])
})
