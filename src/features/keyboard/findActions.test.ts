import {expect, it} from 'vitest'
import {findActions} from './findActions'

const offered = ['Edit', 'Remove text', 'Mark as unread', 'Mark every conversation as read', 'Turn notifications off'].map(label => ({
  label, action: {searchWords: label.startsWith('Turn') ? 'mute silence' : undefined, destructive: label.startsWith('Remove')},
}))
const found = (query: string, all: Parameters<typeof findActions>[0] = offered) => findActions(all, query).map(({label}) => label)

it('finds those with a word that begins with each word asked for, in any order', () => {
  expect(found('mark')).toEqual(['Mark as unread', 'Mark every conversation as read'])
  expect(found('  READ mark ')).toEqual(['Mark every conversation as read'])
  expect(found('ead')).toEqual([])
  expect(found('mark nothing')).toEqual([])
})

it('finds one by other words for it', () => {
  expect(found('mute')).toEqual(['Turn notifications off'])
})

it('offers nothing before there’s something to go by', () => {
  expect([found(''), found('  ')]).toEqual([[], []])
})

it('puts those first that begin with what was typed, and what can’t be undone last', () => {
  expect(found('e', [{label: 'Mark every', action: {}}, {label: 'Empty it', action: {destructive: true}}, {label: 'Edit', action: {}}])).toEqual(['Edit', 'Mark every', 'Empty it'])
})

it('takes signs for what they are', () => {
  expect(found('edit (')).toEqual(['Edit'])
  expect(found('don’t', [{label: 'Don’t send', action: {}}])).toEqual(['Don’t send'])
  expect(found('(')).toEqual([])
  expect(found('don\'t', [{action: {}, label: 'Don’t send'}]), 'as a keyboard has it').toEqual(['Don’t send'])
  expect(found('e\u0301', [{action: {}, label: '\u00e9diter'}]), 'however an accent is written').toEqual(['\u00e9diter'])
})
