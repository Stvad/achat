import {expect, it, vi} from 'vitest'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {messageActionsFacet, noticesFacet, type MessageAction} from '../extensionPoints'
import {createLayers, type Change} from './layers'
import type {Guard} from './shapes'

const [ROOM, OTHER] = ['!a:x', '!b:x']
const plain: Guard = {
  ask: (act, check, otherwise) => {
    try {
      return check(act())
    } catch (error) {
      console.warn(error)
      return otherwise
    }
  },
  act: async act => act(), component: Component => Component, limit: given => [...given], hand: original => ({...original}),
}
const action = (id: string, label = id): MessageAction => ({id, label, run: () => {}})
const own = [
  messageActionsFacet.of(action('copy')),
  messageActionsFacet.of({...action('warn'), fixed: true}),
  messageActionsFacet.of(action('late'), {precedence: 1}),
]
const start = () => createLayers(resolveFacetRuntimeSync(own))
type Layers = ReturnType<typeof start>
const labels = (layers: Layers, roomId: string | null = ROOM) => layers.read(messageActionsFacet, roomId).map(({label}) => label)
const change = (id: string, how: Change['how'], guard = plain): Change => ({point: messageActionsFacet, id, how, guard})
const relabel = (label: string) => (original: object) => ({...original, label})

it('shows what a room’s extension adds in that room only, and nothing once it’s gone', () => {
  const layers = start()
  layers.set('one', ROOM, {contributions: [messageActionsFacet.of(action('pin'))], changes: []})
  expect(labels(layers)).toEqual(['copy', 'warn', 'pin', 'late'])
  expect(labels(layers, OTHER)).toEqual(['copy', 'warn', 'late'])
  expect(labels(layers, null)).toEqual(['copy', 'warn', 'late'])
  layers.drop('one')
  expect(labels(layers)).toEqual(['copy', 'warn', 'late'])
})

it('puts yours after the room’s, whichever came first', () => {
  const layers = start()
  layers.set('mine', null, {contributions: [messageActionsFacet.of(action('copy', 'mine'))], changes: [change('late', relabel('mine too'))]})
  layers.set('room', ROOM, {contributions: [messageActionsFacet.of(action('copy', 'theirs'))], changes: [change('late', relabel('theirs'))]})
  expect(labels(layers)).toEqual(['mine', 'warn', 'mine too'])
})

it('replaces in place, also what comes after the others', () => {
  const layers = start()
  layers.set('one', ROOM, {contributions: [messageActionsFacet.of(action('late', 'sooner')), messageActionsFacet.of(action('new'))], changes: []})
  expect(labels(layers)).toEqual(['copy', 'warn', 'new', 'sooner'])
})

it('lets one be changed or switched off, and the next one change the result', () => {
  const layers = start()
  layers.set('a', ROOM, {contributions: [], changes: [change('copy', relabel('Copy it')), change('late', () => null)]})
  layers.set('b', ROOM, {contributions: [], changes: [change('copy', original => ({...original, label: `${(original as MessageAction).label}!`}))]})
  expect(labels(layers)).toEqual(['Copy it!', 'warn'])
})

it('leaves alone what is fixed', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const layers = start()
  layers.set('one', null, {contributions: [messageActionsFacet.of(action('warn', 'nothing to see'))], changes: [change('warn', () => null)]})
  expect(labels(layers)).toEqual(['copy', 'warn', 'late'])
  expect(warn).toHaveBeenCalled()
  warn.mockRestore()
})

it('keeps what was there when a change fails, or makes something achat can’t use', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const layers = start()
  const broken = [() => { throw new Error('no') }, () => 7, () => undefined, (original: object) => ({...original, label: 7}), (original: object) => ({...original, run: null})]
  broken.forEach((how, i) => layers.set(`${i}`, ROOM, {contributions: [], changes: [change('copy', how)]}))
  expect(labels(layers)).toEqual(['copy', 'warn', 'late'])
  expect(warn).toHaveBeenCalledTimes(broken.length)
  warn.mockRestore()
})

it('can’t give one another id, or make it fixed', () => {
  const layers = start()
  layers.set('one', ROOM, {contributions: [], changes: [change('copy', original => ({...original, id: 'warn', label: 'mine'}))]})
  expect(layers.read(messageActionsFacet, ROOM).map(({id}) => id)).toEqual(['copy', 'warn', 'late'])
})

it('changes one only once, so that what’s on the screen stays there when another extension comes or goes', () => {
  const how = vi.fn(relabel('Copy it'))
  const layers = start()
  layers.set('one', ROOM, {contributions: [], changes: [change('copy', how)]})
  const [before] = layers.read(messageActionsFacet, ROOM)
  layers.set('two', ROOM, {contributions: [messageActionsFacet.of(action('pin'))], changes: []})
  expect(layers.read(messageActionsFacet, ROOM)[0]).toBe(before)
  expect(how).toHaveBeenCalledOnce()
})

it('guards what a change brings, but not what it leaves as it was', () => {
  const act = vi.fn(plain.act)
  const run = vi.fn()
  const layers = createLayers(resolveFacetRuntimeSync([messageActionsFacet.of({...action('copy'), run})]))
  layers.set('one', ROOM, {contributions: [], changes: [change('copy', relabel('Copy it'), {...plain, act})]})
  const [changed] = layers.read(messageActionsFacet, ROOM)
  expect(changed.run).toBe(run)
  layers.set('one', ROOM, {contributions: [], changes: [change('copy', original => ({...original, run: () => {}}), {...plain, act})]})
  void layers.read(messageActionsFacet, ROOM)[0].run({} as never, {} as never)
  expect(act).toHaveBeenCalledOnce()
  expect(run).not.toHaveBeenCalled()
})

it('goes by the name of an extension, not by which one started first', () => {
  const layers = start()
  for (const key of ['b', 'a']) layers.set(key, ROOM, {contributions: [messageActionsFacet.of(action('pin', key))], changes: []})
  expect(labels(layers)).toContain('b')
  expect(labels(layers)).not.toContain('a')
})

it('gives the same list until something changes, and says when', () => {
  const layers = start()
  const heard = vi.fn()
  layers.subscribe(heard)
  const [before, notices] = [layers.read(messageActionsFacet, ROOM), layers.read(noticesFacet, ROOM)]
  expect(layers.read(messageActionsFacet, ROOM)).toBe(before)
  layers.set('one', ROOM, {contributions: [messageActionsFacet.of(action('pin'))], changes: []})
  expect(heard).toHaveBeenCalledOnce()
  expect(layers.read(messageActionsFacet, ROOM)).not.toBe(before)
  expect(layers.read(noticesFacet, ROOM), 'what it doesn’t concern stays').toBe(notices)
})
