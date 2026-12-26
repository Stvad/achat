import {expect, it} from 'vitest'
import {initialsOf} from './pictureText'

it('takes the initials a person would', () => {
  expect(initialsOf('Bea Miller')).toBe('BM')
  expect(initialsOf('bea')).toBe('B')
  expect(initialsOf('The Lake House Trip')).toBe('TL')
  expect(initialsOf('(old) plans')).toBe('OP')
  expect(initialsOf('@bea:example.org')).toBe('B')
  expect(initialsOf('🏔 Trip')).toBe('🏔T')
  expect(initialsOf('Анна')).toBe('А')
  expect(initialsOf('???')).toBe('')
})
