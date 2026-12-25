import {expect, it} from 'vitest'
import type {VectorDiff} from '@/engine/generated/protocol'
import {applyDiffs} from './diffs'

const after = (diff: VectorDiff<string>) => {
  const list = ['a', 'b', 'c']
  applyDiffs(list, [diff])
  return list.join('')
}

it('applies each change the engine can send', () => {
  expect(after({op: 'append', values: ['d', 'e']})).toBe('abcde')
  expect(after({op: 'clear'})).toBe('')
  expect(after({op: 'push_front', value: 'x'})).toBe('xabc')
  expect(after({op: 'push_back', value: 'x'})).toBe('abcx')
  expect(after({op: 'pop_front'})).toBe('bc')
  expect(after({op: 'pop_back'})).toBe('ab')
  expect(after({op: 'insert', index: 1, value: 'x'})).toBe('axbc')
  expect(after({op: 'set', index: 1, value: 'x'})).toBe('axc')
  expect(after({op: 'remove', index: 1})).toBe('ac')
  expect(after({op: 'truncate', length: 1})).toBe('a')
  expect(after({op: 'reset', values: ['x', 'y']})).toBe('xy')
})
