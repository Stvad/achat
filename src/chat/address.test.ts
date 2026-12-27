import {expect, it} from 'vitest'
import {addressIn, messageLink, messagesLinkedIn} from './address'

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

it('takes no sentence for a person, whatever holds its words apart', () => {
  for (const gap of [' ', '\u00a0', '\u2800', '\u3164', '\uffa0', '\u115f', '\u200b', '\u00ad', '\u202e', '\u2067', '\u200f', '\0'])
    for (const text of [`@your${gap}account:x.org`, `@a:x.org${gap}is${gap}locked`]) expect(addressIn(text), JSON.stringify(text)).toBeNull()
  const long = (length: number) => `@${'a'.repeat(length - 7)}:x.org`
  expect([addressIn(long(255)), addressIn(long(256))]).toEqual([{kind: 'person', id: long(255)}, null])
  for (const id of ['@Bea_1=./+-:example.org:8448', '@bea:[2001:db8::1]:80', '@зоя:example.org']) expect(addressIn(id)).toEqual({kind: 'person', id})
})

it('finds the messages that a text links to, but not in hidden words or what it answers', () => {
  const link = (href: string) => `<a href="${href}">words</a>`
  const [first, second] = [messageLink('!r:x.org', '$a', 'x.org'), 'https://matrix.to/#/!other/$b']
  expect(messagesLinkedIn(`see <b>${link(first)}</b> and ${link(second)}`)).toEqual([{roomId: '!r:x.org', eventId: '$a'}, {roomId: '!other', eventId: '$b'}])
  expect(messagesLinkedIn(`<span data-mx-spoiler><b>${link(first)}</b></span><mx-reply><blockquote>${link(second)}</blockquote></mx-reply>`)).toEqual([])
  expect(messagesLinkedIn(['@bea:x.org', '#lake:x.org', '!r:x.org', '!r:x.org/a%', '!r:x.org/$a%20b', `!r:x.org/$${'a'.repeat(300)}`].map(id => link(`https://matrix.to/#/${id}`)).join(' '))).toEqual([])
  for (const html of [undefined, null, 3, '']) expect(messagesLinkedIn(html)).toEqual([])
  // As in an edit that's on its way.
  expect(messagesLinkedIn(null, `(see ${first}).`)).toEqual([{roomId: '!r:x.org', eventId: '$a'}])
  expect(messagesLinkedIn(`<b>see</b> ${second}<br>and <code>${first}</code>`)).toEqual([{roomId: '!other', eventId: '$b'}])
})
