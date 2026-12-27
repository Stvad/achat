import {expect, it} from 'vitest'
import {findActions} from './findActions'

const offered = ['Edit', 'Remove text', 'Mark as unread', 'Mark every conversation as read', 'Turn notifications off'].map(label => ({
  label, words: label.startsWith('Turn') ? 'mute silence' : undefined, destructive: label.startsWith('Remove'),
}))
const found = (query: string, all: readonly {label: string; words?: string; destructive?: boolean}[] = offered) => findActions(all, query).map(({label}) => label)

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
  expect(found('e', [{label: 'Mark every'}, {label: 'Empty it', destructive: true}, {label: 'Edit'}])).toEqual(['Edit', 'Mark every', 'Empty it'])
})

it('takes signs for what they are', () => {
  expect(found('edit (')).toEqual(['Edit'])
  expect(found('don’t', [{label: 'Don’t send'}])).toEqual(['Don’t send'])
  expect(found('(')).toEqual([])
})
