import {expect, it} from 'vitest'
import {suggestPeople} from './mentions'

const person = (id: string, name: string, me = false) => ({id, name, me, picture: null})
const people = [person('@ann:x', 'Ann Lee'), person('@sam1:x', 'Sam (@sam1:x)'), person('@sam2:x', 'Sam (@sam2:x)'), person('@me:x', 'Annika', true)]

it('finds people by any part of their name, but not me', () => {
  expect(suggestPeople(people, 'an').map(({text}) => text)).toEqual(['@Ann Lee '])
  expect(suggestPeople(people, 'LEE')[0].mention).toEqual({userId: '@ann:x', text: '@Ann Lee'})
  expect(suggestPeople(people, '')).toHaveLength(3)
})

it('tells two people with one name apart', () => {
  expect(suggestPeople(people, 'sam').map(({text, label}) => [text, label])).toEqual([['@sam1:x ', 'Sam (@sam1:x)'], ['@sam2:x ', 'Sam (@sam2:x)']])
})

it('tells someone about the message whose name is a space, ends in one, or looks like code or an address', () => {
  const textFor = (name: string) => suggestPeople([person('@ann:x', name)], '')[0].mention!.text
  expect(textFor('Ann ')).toBe('@Ann')
  expect(textFor(' ')).toBe('@ann:x')
  expect(textFor('An`n`')).toBe('@ann:x')
  expect(textFor('Ann https://x.org')).toBe('@ann:x')
})
