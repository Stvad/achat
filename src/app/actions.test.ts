import {expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {applicable, runAction} from './actions'
import {actionsFacet, type Action, type MessagePlace} from './extensionPoints'

const at: MessagePlace = {message: {id: '1'} as Message, chat: {} as ChatApi, compose: () => {}}
const action = (id: string, more: Partial<Action> = {}): Action => ({id, about: 'message', label: id, run: () => {}, ...more})
const orderOf = (...actions: Action[]) => resolveFacetRuntimeSync(actions.map(each => actionsFacet.of(each))).read(actionsFacet).map(({id}) => id).join(' ')

it('keeps the order they came in, unless one says where it goes', () => {
  expect(orderOf(action('a'), action('b'), action('c'))).toBe('a b c')
  expect(orderOf(action('a'), action('b'), action('c', {after: 'a'}))).toBe('a c b')
  expect(orderOf(action('a'), action('b'), action('c', {before: 'a'}))).toBe('c a b')
})

it('puts several at the same place in the order they came in, each with what follows it', () => {
  expect(orderOf(action('a'), action('z'), action('b', {after: 'a'}), action('c', {after: 'a'}), action('d', {after: 'b'}))).toBe('a b d c z')
  expect(orderOf(action('z'), action('a'), action('b', {before: 'a'}), action('c', {before: 'a'}))).toBe('z b c a')
})

it('leaves one where it came if what it goes by isn’t there, and loses none that go by each other', () => {
  expect(orderOf(action('a'), action('b', {after: 'gone'}), action('c'))).toBe('a b c')
  expect(orderOf(action('a'), action('b', {before: 'gone', after: 'c'}), action('c'))).toBe('a c b')
  expect(orderOf(action('a', {after: 'b'}), action('b', {after: 'a'}), action('self', {after: 'self'}), action('c')).split(' ').sort()).toEqual(['a', 'b', 'c', 'self'])
})

it('offers what applies, without one that can’t judge', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const broken = () => { throw new Error('unexpected content') }
  expect(applicable([action('a'), action('b', {applies: () => false}), action('c', {applies: broken})], at).map(({id}) => id)).toEqual(['a'])
})

it('runs one only while it still applies, however it was reached', async () => {
  const run = vi.fn()
  let isThere = true
  const one = action('a', {applies: () => isThere, run})
  await runAction(one, at)
  expect(run.mock.calls).toEqual([[at]])
  isThere = false
  await expect(runAction(one, at)).rejects.toThrow('isn’t possible any more')
  expect(run).toHaveBeenCalledTimes(1)
})
