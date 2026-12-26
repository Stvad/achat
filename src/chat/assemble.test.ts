import {expect, it} from 'vitest'
import type {Message} from './api'
import {createAssembler} from './assemble'

const own = (body: string) => ({body}) as Message
const part = (message: Message, id: string, seenBy: string[] = []) => ({own: message, others: {id, replyTo: null, seenBy}})

it('gives back the same objects where nothing changed, and the same list when nothing did', () => {
  const assemble = createAssembler()
  const [a, b] = [own('a'), own('b')]
  const first = assemble([part(a, '1'), part(b, '2')])
  expect(assemble([part(a, '1'), part(b, '2')])).toBe(first)
  const seen = assemble([part(a, '1'), part(b, '2', ['@c:x'])])
  expect(seen[0]).toBe(first[0])
  expect(seen[1]).toEqual({body: 'b', id: '2', replyTo: null, seenBy: ['@c:x']})
  const edited = assemble([part(own('a!'), '1'), part(b, '2', ['@c:x'])])
  expect(edited.map(({body}) => body)).toEqual(['a!', 'b'])
  expect(edited[1]).toBe(seen[1])
})
