import {expect, it} from 'vitest'
import type {Message, Seen} from './api'
import {createAssembler} from './assemble'

const own = (id: string, body = id) => ({id, body}) as Message
const part = (message: Message, seenBy: Seen[] = []) => ({own: message, others: {replyTo: null, linked: [], linkPreviews: [], thread: null, seenBy, read: null, isChanging: false}})

it('gives back the same objects where nothing changed, and the same list when nothing did', () => {
  const assemble = createAssembler()
  const [a, b] = [own('a'), own('b')]
  const first = assemble([part(a), part(b)])
  expect(assemble([part(a), part(b)])).toBe(first)
  const seen = assemble([part(a), part(b, [{id: '@c:x', at: 5}])])
  expect(seen[0]).toBe(first[0])
  expect(seen[1]).toEqual({id: 'b', body: 'b', replyTo: null, linked: [], linkPreviews: [], thread: null, seenBy: [{id: '@c:x', at: 5}], read: null, isChanging: false})
  const edited = assemble([part(own('a', 'a!')), part(b, [{id: '@c:x', at: 5}])])
  expect(edited.map(({body}) => body)).toEqual(['a!', 'b'])
  expect(edited[1]).toBe(seen[1])
})
