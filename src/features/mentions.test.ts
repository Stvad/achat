import {expect, it} from 'vitest'
import {suggestPeople} from './mentions'

const person = (id: string, name: string, me = false) => ({id, name, me})
const people = [person('@ann:x', 'Ann Lee'), person('@sam1:x', 'Sam (@sam1:x)'), person('@sam2:x', 'Sam (@sam2:x)'), person('@me:x', 'Annika', true)]

it('finds people by any part of their name, but not me', () => {
  expect(suggestPeople(people, 'an', ' ').map(({text}) => text)).toEqual([' @Ann Lee '])
  expect(suggestPeople(people, 'LEE', '')[0].mention).toEqual({userId: '@ann:x', text: '@Ann Lee'})
  expect(suggestPeople(people, '', '')).toHaveLength(3)
})

it('tells two people with one name apart', () => {
  expect(suggestPeople(people, 'sam', '').map(({text, label}) => [text, label])).toEqual([['@sam1:x ', 'Sam (@sam1:x)'], ['@sam2:x ', 'Sam (@sam2:x)']])
})
