import {expect, it} from 'vitest'
import {createReuser} from './reuse'

const item = (id: string, count = 1) => ({id, reactions: [{key: 'x', count}]})

it('keeps every object that did not change, and the list itself when none did', () => {
  const reuse = createReuser<ReturnType<typeof item>>()
  const first = reuse([item('a'), item('b')])
  expect(reuse([item('a'), item('b')])).toBe(first)
  const second = reuse([item('a'), item('b', 2), item('c')])
  expect(second[0]).toBe(first[0])
  expect(second[1]).not.toBe(first[1])
  expect(second[1].reactions[0].count).toBe(2)
})

it('notices reordering and removal', () => {
  const reuse = createReuser<ReturnType<typeof item>>()
  reuse([item('a'), item('b')])
  expect(reuse([item('b'), item('a')]).map(i => i.id)).toEqual(['b', 'a'])
  expect(reuse([item('b')]).map(i => i.id)).toEqual(['b'])
})
