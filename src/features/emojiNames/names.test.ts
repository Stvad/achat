import {expect, it} from 'vitest'
import {emojiNamed, findNamed} from './names'

const found = (query: string, used: readonly string[] = []) => findNamed(query, used).map(({text}) => text)

it('knows the names people have from Slack and GitHub, and the emoji’s own', () => {
  for (const [name, emoji] of [['tada', '🎉'], ['party_popper', '🎉'], ['+1', '👍'], ['thumbsup', '👍'], ['heart', '❤️'], ['x', '❌'], ['100', '💯'],
    ['thinking', '🤔'], ['thinking_face', '🤔'], ['facepalm', '🤦'], ['face_palm', '🤦'], ['flag-de', '🇩🇪'], ['TADA', '🎉'], ['pinata', '🪅']]) expect(emojiNamed(name), name).toBe(emoji)
  expect(emojiNamed('tad')).toBeUndefined()
  expect(emojiNamed('constructor')).toBeUndefined()
})

it('means what Slack means by a name that is another emoji’s elsewhere', () => {
  expect(emojiNamed('camel')).toBe('🐫')
  expect(emojiNamed('pencil')).toBe('📝')
  expect(emojiNamed('email')).toBe('✉️')
})

it('offers the one with exactly that name first, and says the name that was meant', () => {
  expect(found('tada')[0]).toBe('🎉')
  expect(findNamed('tad', [])[0]).toEqual({text: '🎉', name: 'tada'})
  expect(findNamed('party_p', [])[0]).toEqual({text: '🎉', name: 'party_popper'})
  expect(found('fire', ['❤️‍🔥']).slice(0, 2)).toEqual(['🔥', '❤️‍🔥'])
})

it('then those used most, in that order, however they’re found', () => {
  expect(found('hap', ['😂', '👍', '😄']).slice(0, 2)).toEqual(['😂', '😄'])
  expect(found('hear', ['💙', '\u2764']).slice(0, 2)).toEqual(['💙', '❤️'])
  expect(found('wav', ['👋🏽'])[0], 'in whatever tone').toBe('👋')
})

it('then names that start like that, before those with such a word later, and then other words for it', () => {
  const smiles = found('smil')
  expect(smiles[0]).toBe('😄')
  expect(found('popper')).toEqual(['🎉'])
  expect(found('invader')).toEqual(['👾'])
  expect(found('hooray')).toContain('🎉')
  expect(found('sad')).toContain('😢')
})

it('takes digits only for a whole name, because it’s mostly a time', () => {
  expect(found('10')).toEqual([])
  expect(found('100')).toEqual(['💯'])
})

it('offers a few, and each once', () => {
  const some = found('he', ['❤️', '❤️', '🫶🏽', '🫶'])
  expect(some.length).toBe(10)
  expect(new Set(some).size).toBe(10)
  expect(found('nosuchthing')).toEqual([])
})
