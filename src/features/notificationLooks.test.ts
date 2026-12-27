import {expect, it, vi} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {createGuard} from '@/app/extensions/guard'
import {createLayers} from '@/app/extensions/layers'
import {bring, type Extension} from '@/app/extensions/offer'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {backgroundFacet} from '@/app/extensionPoints'
import {messageNotificationsFeature} from './messageNotifications'
import {createLooks, settleLooks, together} from './notificationLooks'

const FOLLOWS = 'notifications-follow-rooms'

const room = (id: string) => ({id, name: id, direct: false}) as RoomSummary
const NONE = {looks: {}, running: [], unsaid: []}
const [A, B] = [room('!a:x'), room('!b:x')]
const start = () => {
  const layers = createLayers(resolveFacetRuntimeSync([]))
  const state = {waiting: [] as string[]}
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  return {state, looksOf: createLooks({read: layers.read, broughtBy: layers.broughtBy, waiting: () => state.waiting}), add: (key: string, extension: Extension, rooms: string[] | null = null) => layers.set(key, {kind: 'person', rooms}, bring(extension, 'person', guard, () => {}, rooms))}
}

it('makes one of what several want: the least shown, silent if one says so, and otherwise the last word', () => {
  expect(together([])).toBeNull()
  expect(together([null, null])).toBeNull()
  expect(together([{show: 'nothing', title: 'One', sign: 'A'}, null, {show: 'name', silent: true, title: 'Two'}, {silent: false, title: ' '}])).toEqual({show: 'nothing', silent: true, title: 'Two', sign: 'A'})
  expect(together([{silent: false}])).toEqual({show: undefined, silent: undefined, title: undefined, sign: undefined})
})

it('asks about a room again only when something about it or an extension changed', () => {
  const {looksOf, add} = start()
  expect(looksOf([A, B]).get(A.id)).toEqual(NONE)
  const look = vi.fn(({name}: RoomSummary) => ({title: `${name}!`}))
  add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look}), [A.id])
  expect([...looksOf([A, B])]).toEqual([[A.id, {looks: {one: expect.objectContaining({title: '!a:x!'})}, running: ['one'], unsaid: []}], [B.id, NONE]])
  looksOf([A, B])
  expect(look).toHaveBeenCalledOnce()
  expect(looksOf([{...A, name: 'New'}, B]).get(A.id)?.looks.one.title).toBe('New!')
})

it.each<[string, () => unknown]>([['fails', () => { throw new Error('no') }], ['gives words', () => 'nothing'], ['answers later', async () => ({show: 'nothing'})], ['gives a list', () => [{show: 'nothing'}]]])('leaves a room as it is where one %s', (_, look) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {looksOf, add} = start()
  add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look: look as () => null}))
  expect(looksOf([A]).get(A.id), 'and isn’t taken for one that wants nothing').toEqual({looks: {}, running: ['one'], unsaid: ['one']})
  vi.restoreAllMocks()
})

it.each([null, undefined])('takes %s for wanting nothing any more, so that nothing goes on unsaid', answer => {
  const {looksOf, add} = start()
  add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look: () => answer}))
  expect(settleLooks(looksOf([A]).get(A.id)!, {one: {silent: true}})).toEqual({look: null, looks: {}})
})

it('goes on with the rest where one part is no use, and hides rather too much', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {looksOf, add} = start()
  const made = (look: object) => {
    add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look: () => look}))
    return looksOf([A]).get(A.id)?.looks.one
  }
  for (const sign of ['', ' ', 'abc', null, 7, '\u200b', '\u202e', '\u3164', '\u2800', `e${'\u0301'.repeat(5000)}`]) expect(made({show: 'nothing', sign}), JSON.stringify(sign)?.slice(0, 20)).toEqual({show: 'nothing', silent: undefined, sign: undefined, title: undefined})
  expect(made({title: '🎁'.repeat(300)})?.title).toBe('🎁'.repeat(200))
  expect(made({title: 7, silent: 'yes', show: 'name', sign: 'A'})).toEqual({show: 'name', silent: undefined, sign: 'A', title: undefined})
  expect([made({show: 'message'})?.show, made({show: null})?.show, made({show: 'hidden'})?.show, made({show: false})?.show]).toEqual([undefined, undefined, 'nothing', 'nothing'])
  vi.restoreAllMocks()
})

it('takes an emoji of several parts, or two letters, for a sign', () => {
  const {looksOf, add} = start()
  for (const sign of ['👩‍👩‍👧', 'AB', 'é', '🏳️‍🌈']) {
    add('one', ({notificationLooksFacet: looks}) => looks.of({id: 'one', look: () => ({sign})}))
    expect(looksOf([A]).get(A.id)?.looks.one.sign).toBe(sign)
  }
})

it('keeps what those wanted that can’t say so now, and nothing of others', () => {
  const {looksOf, add, state} = start()
  const now = (before?: Parameters<typeof settleLooks>[1]) => settleLooks(looksOf([A]).get(A.id)!, before)
  const wants = (look: object | null) => add('own quiet', ({notificationLooksFacet: looks}) => looks.of({id: 'quiet', look: () => look}))
  wants({show: 'nothing', silent: true})
  const {looks} = now()
  expect(looks).toEqual({'own quiet': expect.objectContaining({show: 'nothing', silent: true})})
  state.waiting = ['own other']
  expect(now({'own other': {title: 'Lake', sign: 'L'}, ...looks}).look, 'both').toEqual({show: 'nothing', silent: true, title: 'Lake', sign: 'L'})
  wants({show: 'name'})
  expect(now(looks).look, 'one that runs may want to show more again').toEqual({show: 'name'})
  wants(null)
  expect(now(looks), 'or nothing any more, which is as when it’s off').toEqual({look: null, looks: {}})
  state.waiting = ['own quiet']
  expect(now(looks), 'as when achat starts').toEqual({look: looks['own quiet'], looks})
  wants({show: 'name', title: 'New'})
  expect(now(looks).look, 'rather too little').toEqual({show: 'nothing', silent: true, title: 'New'})
  expect(now({})).toEqual(now())
})

it('keeps nothing of somebody else who was signed in here before, also while one’s own don’t run yet', () => {
  const {looksOf, state} = start()
  state.waiting = ['own mine']
  expect(settleLooks(looksOf([A]).get(A.id)!, {'own theirs': {show: 'nothing', silent: true}, 'own theirs\nown other': {title: 'Lake'}})).toEqual({look: null, looks: {}})
})

it('keeps what one made of another’s wish, whichever of the two doesn’t run', () => {
  const [calls, hides]: Extension[] = [
    ({notificationLooksFacet: looks}) => looks.of({id: 'name', look: () => ({title: 'Lake'})}),
    ({notificationLooksFacet: looks, change}) => change(looks, 'name', one => ({...one, look: () => ({show: 'nothing', title: 'Lake'})})),
  ]
  const both = start()
  both.add('own a', calls)
  both.add('own b', hides)
  const {look, looks} = settleLooks(both.looksOf([A]).get(A.id)!)
  expect(look).toEqual({show: 'nothing', title: 'Lake'})
  for (const [there, waiting] of [['own a', 'own b'], ['own b', 'own a']]) {
    const {add, looksOf, state} = start()
    add(there, there === 'own a' ? calls : hides)
    state.waiting = [waiting]
    expect(settleLooks(looksOf([A]).get(A.id)!, looks).look, `without ${waiting}`).toEqual(look)
    state.waiting = []
    expect(settleLooks(looksOf([A]).get(A.id)!, looks).look?.show, `${waiting} is off`).toBeUndefined()
  }
  const {looksOf, state} = start()
  state.waiting = ['own b']
  expect(settleLooks(looksOf([A]).get(A.id)!, looks), 'without the one that added it, there’s nothing to change').toEqual({look: null, looks: {}})
})

it('is only for a person’s own', () => {
  const guard = createGuard({onlyIn: A.id, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const one = {id: 'one', look: () => null}
  const [adding, changing]: Extension[] = [({notificationLooksFacet: looks}) => looks.of(one), ({notificationLooksFacet: looks, change}) => change(looks, 'one', () => one)]
  for (const extension of [adding, changing]) {
    expect(() => bring(extension, 'room', guard, () => {})).toThrow('Only your own extensions')
    expect(() => bring(extension, 'person', guard, () => {})).not.toThrow()
  }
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
