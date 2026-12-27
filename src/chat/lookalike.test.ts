import {expect, it} from 'vitest'
import {mixedUpAmong, tellApart} from './lookalike'

const named = (...names: (string | null)[]) => [...tellApart(names.map((name, i) => ({id: `@${i}:x`, name}))).values()]

it('adds the id only where someone could be mistaken for someone else', () => {
  expect(named('Ann', 'Bob', null)).toEqual(['Ann', 'Bob', '@2:x'])
  expect(named('Ann', ' ann\u200B', 'Bob')).toEqual(['Ann (@0:x)', ' ann\u200B (@1:x)', 'Bob'])
  for (const name of ['@ann:x', 'You\u200B', '\uFF39\uFF4F\uFF55', '\uFF20ann:x', '\u202Enna']) expect(named(name)).toEqual([`${name} (@0:x)`])
})

it('takes someone who wrote more than once for one person, whatever they were called then', () => {
  const isMixedUp = mixedUpAmong([{id: '@a:x', name: 'Ann'}, {id: '@a:x', name: 'Ann'}, {id: '@a:x', name: 'ann'}, {id: '@b:x', name: 'Bob'}, {id: '@c:x', name: 'BOB'}])
  expect(['Ann', 'ann', 'Bob', 'BOB', 'Kim', null].filter(isMixedUp)).toEqual(['Bob', 'BOB'])
})
