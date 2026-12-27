import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {fuzz} from '@/fuzz.testing'
import {actionsFacet, roomFiltersFacet, textLinksFacet, type Action, type RoomFilters, type TextLinks} from '../extensionPoints'
import {createGuard} from './guard'
import {createLayers} from './layers'
import {bring} from './offer'

// An extension can contain any mistake. achat then has to be as it would be without it.

const ROOM = '!a:x'
const EVERYTHING = {withNullPrototype: false, values: [fc.string(), fc.integer(), fc.boolean(), fc.constant(null), fc.constant(undefined), fc.constant(Symbol('x'))]}
/** A function that throws, or answers with anything. */
const doing = fc.oneof(fc.anything(EVERYTHING).map(answer => () => answer), fc.constant(() => { throw new Error('no') }), fc.constant(() => new Proxy({}, {get: () => { throw new Error('trap') }})))
const part = fc.oneof(fc.anything(EVERYTHING), doing, fc.constantFrom('copy', 'warn', 'late'))
const id = fc.constantFrom('copy', 'warn', 'late', 'new', 'leave')
const which = fc.oneof(id, fc.constantFrom('*', {about: 'message'}, {about: 'room'}, {about: 'weather'}))
const item = fc.dictionary(fc.constantFrom('about', 'before', 'after', 'label', 'run', 'applies', 'find', 'choices', 'fixed', 'destructive', 'swipeIcon'), part)
const answering = <T,>(answer: fc.Arbitrary<T>) => fc.oneof(answer.map(value => () => value), doing)
/** Mostly right, so that it gets past the first look. */
const good = {
  actionsFacet: fc.record({about: fc.constantFrom('message', 'room', 'person'), label: fc.string(), run: doing, applies: doing}),
  textLinksFacet: fc.record({find: answering(fc.array(fc.oneof(fc.record({start: fc.nat(3), end: fc.nat(3), href: fc.string()}), fc.anything(EVERYTHING)), {maxLength: 3}))}),
  roomFiltersFacet: fc.record({choices: answering(fc.array(fc.record({id: fc.string(), label: fc.string(), matches: doing, isLast: doing}), {maxLength: 3}))}),
}
const brings = fc.array(fc.constantFrom(...Object.keys(good) as (keyof typeof good)[]).chain(point => fc.record({
  point: fc.constant(point), id, which, item: fc.oneof({weight: 3, arbitrary: good[point]}, item), change: fc.boolean(), person: fc.boolean(),
  how: fc.oneof(doing, fc.oneof(good[point], item).map(over => (original: object) => ({...original, ...over}))),
})), {minLength: 1, maxLength: 5})

const own = [
  actionsFacet.of({about: 'message', id: 'copy', label: 'copy', run: () => {}}),
  actionsFacet.of({about: 'message', id: 'warn', label: 'warn', run: () => {}, fixed: true}),
  actionsFacet.of({about: 'message', id: 'late', label: 'late', run: () => {}}, {precedence: 1}),
  actionsFacet.of({about: 'room', id: 'leave', label: ({room}) => room.name, run: () => {}}),
  textLinksFacet.of({id: 'copy', find: () => [{start: 0, end: 1, href: 'x'}]}),
  roomFiltersFacet.of({id: 'copy', choices: () => [{id: 'a', label: 'a', matches: () => true}]}),
]

const tryAll = async (actions: readonly Action[], links: readonly TextLinks[], filters: readonly RoomFilters[]) => {
  for (const {id, label, applies, run} of actions) {
    expect([typeof id, typeof (typeof label === 'function' ? label({room: {name: 'Lake'}} as never) : label)]).toEqual(['string', 'string'])
    expect([true, false, undefined]).toContain(applies?.({} as never))
    await Promise.resolve(run({} as never)).catch((error: unknown) => expect(error).toBeInstanceOf(Error))
  }
  for (const {find} of links) for (const {href, start, end} of find('text')) expect([typeof href, typeof start, typeof end]).toEqual(['string', 'number', 'number'])
  for (const {choices} of filters) for (const {label, matches, isLast = () => false} of choices({} as never)) expect([typeof label, typeof matches({} as never), typeof isLast({} as never)]).toEqual(['string', 'boolean', 'boolean'])
}

fuzz('gives achat only what it can use, whatever an extension brings', 200, fc.asyncProperty(brings, async parts => {
  const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const layers = createLayers(resolveFacetRuntimeSync(own))
    parts.forEach(({point, id, which, item, change, person, how}, i) => {
      const kind = person ? 'person' : 'room'
      const guard = createGuard({onlyIn: person ? null : ROOM, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
      try {
        const extension = (achat: Record<string, {of: (value: unknown) => never}> & {change: (...given: unknown[]) => never}) =>
          (change ? achat.change(achat[point], which, how) : achat[point].of({...item, id}))
        layers.set(`${i}`, {kind, rooms: person ? null : [ROOM]}, bring(extension as never, kind, guard, () => {}))
      } catch (error) {
        expect(error).toBeInstanceOf(Error) // and it isn't there
      }
    })
    for (const roomId of [ROOM, null]) {
      const actions = layers.read(actionsFacet, roomId)
      expect(actions.find(action => action.id === 'warn')).toBe(own[1].value)
      expect(new Set(actions.map(action => `${action.about}/${action.id}`)).size).toBe(actions.length)
      if (!parts.some(({person}) => person)) { // then nothing touches what isn't for a room's extension
        expect(actions.filter(({about}) => about !== 'message')).toEqual([own[3].value])
      }
      await tryAll(actions, layers.read(textLinksFacet, roomId), layers.read(roomFiltersFacet, roomId))
    }
  } finally {
    quiet.mockRestore()
  }
}))
