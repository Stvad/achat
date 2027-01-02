import {expect, it} from 'vitest'
import {isPublic} from './reader'
import {askFor, SITES} from './sites'

it.each([
  ['https://www.youtube.com/watch?v=abc_123&t=5', 'https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dabc_123%26t%3D5'],
  ['https://youtu.be/abc_123', 'https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fyoutu.be%2Fabc_123'],
  ['https://open.spotify.com/track/1', 'https://open.spotify.com/oembed?url=https%3A%2F%2Fopen.spotify.com%2Ftrack%2F1'],
  ['https://vimeo.com/1', 'https://vimeo.com/api/oembed.json?url=https%3A%2F%2Fvimeo.com%2F1'],
  ['https://soundcloud.com/a/b', 'https://soundcloud.com/oembed?format=json&url=https%3A%2F%2Fsoundcloud.com%2Fa%2Fb'],
  ['https://de.m.wikipedia.org/wiki/K%C3%B6ln#Lage', 'https://de.wikipedia.org/api/rest_v1/page/summary/K%C3%B6ln'],
  ['https://en.wikipedia.org/wiki/AC/DC', 'https://en.wikipedia.org/api/rest_v1/page/summary/AC%2FDC'],
  ['https://github.com/someone/some.thing', 'https://api.github.com/repos/someone/some.thing'],
  ['https://news.ycombinator.com/item?id=1', 'https://hacker-news.firebaseio.com/v0/item/1.json'],
])('asks the site’s interface about %s', (link, address) => {
  const asked = askFor(link, SITES)
  expect(asked).toEqual({address, fields: expect.objectContaining({title: expect.any(String)}) as object})
  expect(isPublic(asked.address)).toBe(true)
})

it.each(['https://example.org/youtube.com/watch?v=1', 'https://youtube.com.example.org/watch?v=1', 'https://www.youtube.com/', 'https://github.com/someone/thing/pull/1', 'https://example.org/Ä b'])('asks %s itself', link => {
  expect(askFor(link, SITES)).toEqual({address: new URL(link).href})
})

it('asks the one that was contributed last', () => {
  const own = {id: 'mine', pattern: /^https:\/\/youtu\.be\/(.*)/, ask: 'https://example.org/$1?$2', title: 'name'}
  expect(askFor('https://youtu.be/abc', [...SITES, own])).toEqual({address: 'https://example.org/abc?', fields: {title: 'name'}})
})
