import {expect, it} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {suggest, suggestPeople} from './mentions'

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

const everyone = async (query: string, {may = true, there = people as readonly object[]} = {}) => {
  const chat = {people: {inRoom: async () => there}, roomSettings: {mayMentionEveryone: async () => may}} as unknown as ChatApi
  return (await suggest(query, '!r', chat)).filter(({id}) => id === '@room')
}

it('offers everyone, by the names other apps have for it', async () => {
  for (const query of ['', 'ro', 'room', 'every', 'ALL', 'here', 'channel']) expect(await everyone(query), query).toEqual([{id: '@room', label: '@room', detail: 'Everyone here, 4 people', text: '@room '}])
  expect(await everyone('an')).toEqual([])
})

it('offers everyone after the people, and only to whoever may, where there are several', async () => {
  const chat = {people: {inRoom: async () => people}, roomSettings: {mayMentionEveryone: async () => true}} as unknown as ChatApi
  expect((await suggest('', '!r', chat)).map(({id}) => id)).toEqual(['@ann:x', '@sam1:x', '@sam2:x', '@room'])
  expect(await everyone('room', {may: false})).toEqual([])
  expect(await everyone('room', {there: [...people.slice(2), {...people[0], invited: true}]}), 'with only one other').toEqual([])
})

it('still offers people when it isn’t known who may do that', async () => {
  const chat = {people: {inRoom: async () => people}, roomSettings: {mayMentionEveryone: async () => { throw new Error('offline') }}} as unknown as ChatApi
  expect(await suggest('', '!r', chat)).toHaveLength(3)
})

it('tells someone about the message whose name is a space, ends in one, or looks like code or an address', () => {
  const textFor = (name: string) => suggestPeople([person('@ann:x', name)], '')[0].mention!.text
  expect(textFor('Ann ')).toBe('@Ann')
  expect(textFor(' ')).toBe('@ann:x')
  expect(textFor('An`n`')).toBe('@ann:x')
  expect(textFor('Ann https://x.org')).toBe('@ann:x')
})
