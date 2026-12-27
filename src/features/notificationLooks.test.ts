import {expect, it, vi} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import {bring, type Extension} from '@/app/extensions/offer'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {backgroundFacet} from '@/app/extensionPoints'
import {messageNotificationsFeature} from './messageNotifications'
import {createLooks, together} from './notificationLooks'

const FOLLOWS = 'notifications-follow-rooms'

const room = (id: string) => ({id, name: id, direct: false}) as RoomSummary
const [A, B] = [room('!a:x'), room('!b:x')]
const start = () => {
  const layers = createLayers(resolveFacetRuntimeSync([]))
  const state = {isWhole: true}
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  return {state, looksOf: createLooks({read: layers.read, isWhole: () => state.isWhole}), add: (key: string, extension: Extension, rooms: string[] | null = null) => layers.set(key, {kind: 'person', rooms}, bring(extension, 'person', guard, () => {}, rooms))}
}

it('makes one of what several want: the least shown, silent if one says so, and otherwise the last word', () => {
  expect(together([])).toBeNull()
  expect(together([null, null])).toBeNull()
  expect(together([{show: 'nothing', title: 'One', sign: 'A'}, null, {show: 'name', silent: true, title: 'Two'}, {silent: false, title: ' '}])).toEqual({show: 'nothing', silent: true, title: 'Two', sign: 'A'})
  expect(together([{silent: false}])).toEqual({show: undefined, silent: undefined, title: undefined, sign: undefined})
})

it('asks about a room again only when something about it or an extension changed', () => {
  const {looksOf, add} = start()
  expect(looksOf([A, B]).get(A.id)).toEqual({look: null, isSure: true})
  const look = vi.fn(({name}: RoomSummary) => ({title: `${name}!`}))
  add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look}), [A.id])
  expect([...looksOf([A, B])]).toEqual([[A.id, {look: expect.objectContaining({title: '!a:x!'}), isSure: true}], [B.id, {look: null, isSure: true}]])
  looksOf([A, B])
  expect(look).toHaveBeenCalledOnce()
  expect(looksOf([{...A, name: 'New'}, B]).get(A.id)?.look?.title).toBe('New!')
})

it.each<[string, () => unknown]>([['fails', () => { throw new Error('no') }], ['gives words', () => 'nothing']])('leaves a room as it is where one %s', (_, look) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {looksOf, add} = start()
  add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look: look as () => null}))
  expect(looksOf([A]).get(A.id), 'and isn’t taken for one that wants nothing').toEqual({look: null, isSure: false})
  vi.restoreAllMocks()
})

it('goes on with the rest where one part is no use, and hides rather too much', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {looksOf, add} = start()
  const made = (look: object) => {
    add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look: () => look}))
    return looksOf([A]).get(A.id)?.look
  }
  for (const sign of ['', ' ', 'abc', null, 7, '\u200b', '\u202e', '\u3164', '\u2800', `e${'\u0301'.repeat(5000)}`]) expect(made({show: 'nothing', sign}), JSON.stringify(sign)?.slice(0, 20)).toEqual({show: 'nothing', silent: undefined, sign: undefined, title: undefined})
  expect(made({title: 7, silent: 'yes', show: 'name', sign: 'A'})).toEqual({show: 'name', silent: undefined, sign: 'A', title: undefined})
  expect([made({show: 'message'})?.show, made({show: null})?.show, made({show: 'hidden'})?.show, made({show: false})?.show]).toEqual([undefined, undefined, 'nothing', 'nothing'])
  vi.restoreAllMocks()
})

it('takes an emoji of several parts, or two letters, for a sign', () => {
  const {looksOf, add} = start()
  for (const sign of ['👩‍👩‍👧', 'AB', 'é', '🏳️‍🌈']) {
    add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look: () => ({sign})}))
    expect(looksOf([A]).get(A.id)?.look?.sign).toBe(sign)
  }
})

it('isn’t sure of any while an extension that’s on doesn’t run', () => {
  const {looksOf, add, state} = start()
  add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look: () => ({silent: true})}))
  state.isWhole = false
  expect(looksOf([A]).get(A.id)).toEqual({look: expect.objectContaining({silent: true}), isSure: false})
  state.isWhole = true
  expect(looksOf([A]).get(A.id)?.isSure).toBe(true)
})

it('can’t get between achat and what it leaves for the service worker', () => {
  const layers = createLayers(resolveFacetRuntimeSync(messageNotificationsFeature))
  const before = layers.read(backgroundFacet).find(({id}) => id === FOLLOWS)
  const [guard, tell] = [createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}}), vi.fn()]
  layers.set('one', {kind: 'person', rooms: null}, bring(({change, backgroundFacet: background}) => change(background, FOLLOWS, () => null), 'person', guard, tell))
  expect(before).toBeDefined()
  expect(layers.read(backgroundFacet).find(({id}) => id === FOLLOWS)).toBe(before)
  expect(tell).toHaveBeenCalledWith(`“${FOLLOWS}” can’t be changed.`)
})
