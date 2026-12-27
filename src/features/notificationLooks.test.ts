import {expect, it, vi} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import {bring, type Extension} from '@/app/extensions/offer'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {createLooks, together} from './notificationLooks'

const room = (id: string) => ({id, name: id, direct: false}) as RoomSummary
const [A, B] = [room('!a:x'), room('!b:x')]
const start = () => {
  const layers = createLayers(resolveFacetRuntimeSync([]))
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  return {layers, looksOf: createLooks(layers), add: (key: string, extension: Extension, rooms: string[] | null = null) => layers.set(key, {kind: 'person', rooms}, bring(extension, 'person', guard, () => {}, rooms))}
}

it('makes one of what several want: the least shown, silent if one says so, and otherwise the last word', () => {
  expect(together([])).toBeNull()
  expect(together([null, null])).toBeNull()
  expect(together([{show: 'nothing', title: 'One', sign: 'A'}, null, {show: 'name', silent: true, title: 'Two'}, {silent: false, title: ' '}])).toEqual({show: 'nothing', silent: true, title: 'Two', sign: 'A'})
  expect(together([{silent: false}])).toEqual({show: undefined, silent: false, title: undefined, sign: undefined})
})

it('asks about a room again only when something about it or an extension changed', () => {
  const {looksOf, add} = start()
  expect(looksOf([A, B]).get(A.id)).toBeNull()
  const look = vi.fn(({name}: RoomSummary) => ({title: `${name}!`}))
  add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look}), [A.id])
  expect([...looksOf([A, B])]).toEqual([[A.id, expect.objectContaining({title: '!a:x!'})], [B.id, null]])
  looksOf([A, B])
  expect(look).toHaveBeenCalledOnce()
  expect(looksOf([{...A, name: 'New'}, B]).get(A.id)?.title).toBe('New!')
})

it.each<[string, () => unknown]>([
  ['fails', () => { throw new Error('no') }], ['wants to show more', () => ({show: 'message'})], ['gives too long a sign', () => ({sign: 'abc'})],
  ['gives a sign that is none', () => ({sign: ' '})], ['gives a title that is none', () => ({title: 7})], ['gives words', () => 'nothing'],
])('leaves a room as it is where one %s', (_, look) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {looksOf, add} = start()
  add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look: look as () => null}))
  expect(looksOf([A]).get(A.id)).toBeNull()
  vi.restoreAllMocks()
})

it('takes an emoji of several parts, or two letters, for a sign', () => {
  const {looksOf, add} = start()
  for (const sign of ['👩‍👩‍👧', 'AB', 'é', '🏳️‍🌈']) {
    add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look: () => ({sign})}))
    expect(looksOf([A]).get(A.id)?.sign).toBe(sign)
  }
})
