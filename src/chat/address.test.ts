import {expect, it} from 'vitest'
import {addressIn} from './address'

it('reads people and rooms however they are written', () => {
  const person = {kind: 'person', id: '@bea:example.org'}
  expect(addressIn(' @bea:example.org ')).toEqual(person)
  expect(addressIn('https://matrix.to/#/@bea:example.org')).toEqual(person)
  expect(addressIn('https://matrix.to/#/%40bea%3Aexample.org')).toEqual(person)
  expect(addressIn('https://matrix.to/#/%40bea%2Fwork%3Aexample.org')).toEqual({kind: 'person', id: '@bea/work:example.org'})
  expect(addressIn('#lake:example.org')).toEqual({kind: 'room', address: '#lake:example.org', via: [], messageId: null})
  expect(addressIn('https://matrix.to/#/!abc:example.org/$event?via=one.org&via=two.org:8448'))
    .toEqual({kind: 'room', address: '!abc:example.org', via: ['one.org', 'two.org:8448'], messageId: '$event'})
  expect(addressIn('https://matrix.to/#/!roomWithoutServer?via=one.org')).toMatchObject({address: '!roomWithoutServer', via: ['one.org']})
})

it('is not fooled by anything else', () => {
  for (const text of ['', 'Bea', 'bea@example.org', '@bea', '#lake', 'https://matrix.to.evil.org/#/@bea:example.org', 'https://matrix.to/#/', 'https://matrix.to/#/%E0%A4%A', 'https://example.org/#/@bea:example.org'])
    expect(addressIn(text)).toBeNull()
})
