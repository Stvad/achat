import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {fuzz} from '@/fuzz.testing'
import {messageActionsFacet, roomFiltersFacet, textLinksFacet, type MessageAction, type RoomFilters, type TextLinks} from '../extensionPoints'
import {createGuard} from './guard'
import {createLayers} from './layers'
import {bring} from './offer'

// An extension can contain any mistake. achat then has to be as it would be without it.

const EVERYTHING = {withNullPrototype: false, values: [fc.string(), fc.integer(), fc.boolean(), fc.constant(null), fc.constant(undefined), fc.constant(Symbol('x'))]}
/** A function that throws, or answers with anything. */
const doing = fc.oneof(fc.anything(EVERYTHING).map(answer => () => answer), fc.constant(() => { throw new Error('no') }), fc.constant(() => new Proxy({}, {get: () => { throw new Error('trap') }})))
const part = fc.oneof(fc.anything(EVERYTHING), doing, fc.constantFrom('copy', 'warn', 'late'))
const id = fc.constantFrom('copy', 'warn', 'late', 'new')
const item = fc.dictionary(fc.constantFrom('label', 'run', 'applies', 'find', 'choices', 'fixed', 'destructive', 'swipeIcon'), part)
/** Mostly right, so that it gets past the first look. */
const good = fc.record({label: fc.string(), run: doing, applies: doing, find: doing, choices: doing})
const brings = fc.array(fc.record({
  point: fc.constantFrom('messageActionsFacet', 'textLinksFacet', 'roomFiltersFacet'), id, item: fc.oneof(good, item), change: fc.boolean(), how: fc.oneof(doing, item.map(over => (original: object) => ({...original, ...over}))),
}), {minLength: 1, maxLength: 4})

const own = [
  messageActionsFacet.of({id: 'copy', label: 'copy', run: () => {}}),
  messageActionsFacet.of({id: 'warn', label: 'warn', run: () => {}, fixed: true}),
  messageActionsFacet.of({id: 'late', label: 'late', run: () => {}}, {precedence: 1}),
]

const tryAll = async (actions: readonly MessageAction[], links: readonly TextLinks[], filters: readonly RoomFilters[]) => {
  for (const {id, label, applies, run} of actions) {
    expect([typeof id, typeof label]).toEqual(['string', 'string'])
    expect([true, false, undefined]).toContain(applies?.({} as never, {} as never))
    await Promise.resolve(run({} as never, {} as never)).catch((error: unknown) => expect(error).toBeInstanceOf(Error))
  }
  for (const {find} of links) for (const {href, start, end} of find('text')) expect([typeof href, typeof start, typeof end]).toEqual(['string', 'number', 'number'])
  for (const {choices} of filters) for (const {label, matches} of choices({} as never)) expect([typeof label, typeof matches({} as never)]).toEqual(['string', 'boolean'])
}

fuzz('gives achat only what it can use, whatever an extension brings', 150, fc.asyncProperty(brings, fc.constantFrom('room', 'person'), async (parts, kind) => {
  const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const layers = createLayers(resolveFacetRuntimeSync(own))
    const roomId = kind === 'room' ? '!a:x' : null
    const guard = createGuard({roomId, watched: act => act(), onSlow: () => {}, onBroken: () => {}})
    parts.forEach(({point, id, item, change, how}, i) => {
      try {
        const extension = (achat: Record<string, {of: (value: unknown) => never}> & {change: (...given: unknown[]) => never}) =>
          (change ? achat.change(achat[point], id, how) : achat[point].of({...item, id}))
        layers.set(`${i}`, roomId, bring(extension as never, kind as 'room' | 'person', guard, roomId))
      } catch (error) {
        expect(error).toBeInstanceOf(Error) // and it isn't there
      }
    })
    const actions = layers.read(messageActionsFacet, '!a:x')
    expect(actions.find(action => action.id === 'warn')).toBe(own[1].value)
    expect(new Set(actions.map(action => action.id)).size).toBe(actions.length)
    await tryAll(actions, layers.read(textLinksFacet, '!a:x'), layers.read(roomFiltersFacet, '!a:x'))
  } finally {
    quiet.mockRestore()
  }
}))
