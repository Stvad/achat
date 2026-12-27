import {expect, it} from 'vitest'
import type {Message} from './api'
import {createAssembler} from './assemble'

const own = (id: string, body = id) => ({id, body}) as Message
const part = (message: Message, seenBy: string[] = []) => ({own: message, others: {replyTo: null, linked: [], thread: null, seenBy, isChanging: false}})

it('gives back the same objects where nothing changed, and the same list when nothing did', () => {
  const assemble = createAssembler()
  const [a, b] = [own('a'), own('b')]
  const first = assemble([part(a), part(b)])
  expect(assemble([part(a), part(b)])).toBe(first)
  const seen = assemble([part(a), part(b, ['@c:x'])])
  expect(seen[0]).toBe(first[0])
  expect(seen[1]).toEqual({id: 'b', body: 'b', replyTo: null, linked: [], thread: null, seenBy: ['@c:x'], isChanging: false})
  const edited = assemble([part(own('a', 'a!')), part(b, ['@c:x'])])
  expect(edited.map(({body}) => body)).toEqual(['a!', 'b'])
  expect(edited[1]).toBe(seen[1])
})
