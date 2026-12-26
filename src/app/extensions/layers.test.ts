import {beforeEach, expect, it, vi} from 'vitest'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {messageActionsFacet, noticesFacet, type MessageAction} from '../extensionPoints'
import {createGuard} from './guard'
import {createLayers, type Change, type Reach} from './layers'

const [ROOM, OTHER] = ['!a:x', '!b:x']
const plain = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
const action = (id: string, label = id): MessageAction => ({id, label, run: () => {}})
const own = [
  messageActionsFacet.of(action('copy')),
  messageActionsFacet.of({...action('warn'), fixed: true}),
  messageActionsFacet.of(action('late'), {precedence: 1}),
]
const start = () => createLayers(resolveFacetRuntimeSync(own))
type Layers = ReturnType<typeof start>
const labels = (layers: Layers, roomId: string | null = ROOM) => layers.read(messageActionsFacet, roomId).map(({label}) => label)
const theirs: Reach = {kind: 'room', rooms: [ROOM]}
const yours: Reach = {kind: 'person', rooms: null}
const tell = vi.fn()
beforeEach(() => tell.mockClear())
const change = (id: string, how: Change['how'], guard = plain): Change => ({point: messageActionsFacet, id, how, guard, tell})
const relabel = (label: string) => (original: object) => ({...original, label})

it('shows what a room’s extension adds in that room only, and nothing once it’s gone', () => {
  const layers = start()
  layers.set('one', theirs, {contributions: [messageActionsFacet.of(action('pin'))], changes: []})
  expect(labels(layers)).toEqual(['copy', 'warn', 'pin', 'late'])
  expect(labels(layers, OTHER)).toEqual(['copy', 'warn', 'late'])
  expect(labels(layers, null)).toEqual(['copy', 'warn', 'late'])
  layers.drop('one')
  expect(labels(layers)).toEqual(['copy', 'warn', 'late'])
})

it('puts yours after the room’s, whichever came first', () => {
  const layers = start()
  layers.set('mine', yours, {contributions: [messageActionsFacet.of(action('copy', 'mine'))], changes: [change('late', relabel('mine too'))]})
  layers.set('room', theirs, {contributions: [messageActionsFacet.of(action('copy', 'theirs'))], changes: [change('late', relabel('theirs'))]})
  expect(labels(layers)).toEqual(['mine', 'warn', 'mine too'])
})

it('replaces in place, also what comes after the others', () => {
  const layers = start()
  layers.set('one', theirs, {contributions: [messageActionsFacet.of(action('late', 'sooner')), messageActionsFacet.of(action('new'))], changes: []})
  expect(labels(layers)).toEqual(['copy', 'warn', 'new', 'sooner'])
})

it('lets one be changed or switched off, and the next one change the result', () => {
  const layers = start()
  layers.set('a', theirs, {contributions: [], changes: [change('copy', relabel('Copy it')), change('late', () => null)]})
  layers.set('b', theirs, {contributions: [], changes: [change('copy', original => ({...original, label: `${(original as MessageAction).label}!`}))]})
  expect(labels(layers)).toEqual(['Copy it!', 'warn'])
})

it('leaves alone what is fixed', () => {
  const layers = start()
  layers.set('one', yours, {contributions: [{...messageActionsFacet.of(action('warn', 'nothing to see')), tell}], changes: [change('warn', () => null)]})
  expect(labels(layers)).toEqual(['copy', 'warn', 'late'])
  expect(tell.mock.calls).toEqual([['“warn” can’t be replaced.'], ['“warn” can’t be changed.']])
})

it('keeps what was there when a change fails, or makes something achat can’t use', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const layers = start()
  const broken = [() => { throw new Error('no') }, () => 7, () => undefined, (original: object) => ({...original, label: 7}), (original: object) => ({...original, run: null})]
  broken.forEach((how, i) => layers.set(`${i}`, theirs, {contributions: [], changes: [change('copy', how)]}))
  expect(labels(layers)).toEqual(['copy', 'warn', 'late'])
  expect(warn).toHaveBeenCalledTimes(broken.length)
  warn.mockRestore()
})

it('can’t give one another id, or make it fixed', () => {
  const layers = start()
  layers.set('one', theirs, {contributions: [], changes: [change('copy', original => ({...original, id: 'warn', label: 'mine'}))]})
  expect(layers.read(messageActionsFacet, ROOM).map(({id}) => id)).toEqual(['copy', 'warn', 'late'])
})

it('changes one only once, so that what’s on the screen stays there when another extension comes or goes', () => {
  const how = vi.fn(relabel('Copy it'))
  const layers = start()
  layers.set('one', theirs, {contributions: [], changes: [change('copy', how)]})
  const [before] = layers.read(messageActionsFacet, ROOM)
  layers.set('two', theirs, {contributions: [messageActionsFacet.of(action('pin'))], changes: []})
  expect(layers.read(messageActionsFacet, ROOM)[0]).toBe(before)
  expect(how).toHaveBeenCalledOnce()
})

it('guards what a change brings, but not what it leaves as it was', async () => {
  const run = vi.fn()
  const watched = vi.fn(act => act() as never)
  const guard = createGuard({onlyIn: null, watched, tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const layers = createLayers(resolveFacetRuntimeSync([messageActionsFacet.of({...action('copy'), run})]))
  layers.set('one', theirs, {contributions: [], changes: [change('copy', relabel('Copy it'), guard)]})
  expect(layers.read(messageActionsFacet, ROOM)[0].run).toBe(run)
  layers.set('one', theirs, {contributions: [], changes: [change('copy', original => ({...original, run: () => {}}), guard)]})
  const [changed] = layers.read(messageActionsFacet, ROOM)
  watched.mockClear()
  await changed.run({} as never, {} as never)
  expect(watched).toHaveBeenCalledOnce()
  expect(run).not.toHaveBeenCalled()
})

it('notes an extension once when its code gets to its own through achat’s', () => {
  const watched = vi.fn(act => act() as never)
  const guard = createGuard({onlyIn: null, watched, tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const inner = () => guard.ask(() => 'inner', String, () => 'none')
  expect(guard.ask(inner, String, () => 'none')).toBe('inner')
  expect(watched).toHaveBeenCalledOnce()
  inner()
  expect(watched).toHaveBeenCalledTimes(2)
})

it('takes a change that was made to what it got, instead of to a copy', () => {
  const layers = start()
  layers.set('one', theirs, {contributions: [], changes: [change('copy', original => Object.assign(original, {label: 'Copy it'}))]})
  expect(labels(layers)).toEqual(['Copy it', 'warn', 'late'])
})

it('asks what was there before when the changed one can’t answer', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const applies = vi.fn(() => true)
  const layers = createLayers(resolveFacetRuntimeSync([messageActionsFacet.of({...action('copy'), applies})]))
  layers.set('one', theirs, {contributions: [], changes: [change('copy', original => ({...original, applies: () => { throw new Error('no') }}))]})
  expect(layers.read(messageActionsFacet, ROOM)[0].applies!({} as never, {} as never)).toBe(true)
  expect(applies).toHaveBeenCalledOnce()
  warn.mockRestore()
})

it('goes by the name of an extension, not by which one started first', () => {
  const layers = start()
  for (const key of ['b', 'a']) layers.set(key, theirs, {contributions: [messageActionsFacet.of(action('pin', key))], changes: []})
  expect(labels(layers)).toContain('b')
  expect(labels(layers)).not.toContain('a')
})

it('lets an extension change what another one adds, whichever name comes first', () => {
  for (const [adds, changes] of [['a', 'b'], ['b', 'a']]) {
    const layers = start()
    layers.set(adds, theirs, {contributions: [messageActionsFacet.of(action('pin'))], changes: []})
    layers.set(changes, theirs, {contributions: [], changes: [change('pin', relabel('Pin it'))]})
    expect(labels(layers)).toContain('Pin it')
  }
})

it('counts yours in the rooms you named, and nowhere else, after what the room says', () => {
  const layers = start()
  layers.set('mine', {kind: 'person', rooms: [ROOM]}, {contributions: [messageActionsFacet.of(action('copy', 'mine'))], changes: []})
  layers.set('room', theirs, {contributions: [messageActionsFacet.of(action('copy', 'theirs'))], changes: []})
  expect([ROOM, OTHER, null].map(roomId => labels(layers, roomId)[0])).toEqual(['mine', 'copy', 'copy'])
})

it('doesn’t let a place that an extension asks for come before what wins over it', () => {
  const layers = start()
  layers.set('room', theirs, {contributions: [messageActionsFacet.of(action('new', 'theirs'), {precedence: 5})], changes: []})
  layers.set('mine', yours, {contributions: [messageActionsFacet.of(action('newer', 'mine'))], changes: []})
  expect(labels(layers).filter(label => ['mine', 'theirs'].includes(label))).toEqual(['theirs', 'mine'])
})

it('says when there’s nothing to change', () => {
  const layers = start()
  layers.set('one', theirs, {contributions: [], changes: [change('coppy', relabel('x'))]})
  expect(labels(layers)).toEqual(['copy', 'warn', 'late'])
  expect(tell).toHaveBeenCalledWith('There’s no “coppy” that it could change.')
})

it('forgets what an extension brought before when it brings something else', () => {
  const layers = start()
  layers.set('one', theirs, {contributions: [messageActionsFacet.of(action('pin'))], changes: []})
  expect(labels(layers)).toContain('pin')
  layers.set('one', theirs, {contributions: [noticesFacet.of({id: 'n', Component: () => null})], changes: []})
  expect(labels(layers)).not.toContain('pin')
})

it('tells an extension when another one has the same id, but not when it takes the place of achat’s', () => {
  const layers = start()
  const adding = (key: string, tell: Change['tell']) => layers.set(key, theirs, {contributions: ['pin', 'copy'].map(id => ({...messageActionsFacet.of(action(id, key)), tell})), changes: []})
  const [first, second] = [vi.fn(), vi.fn()]
  adding('a', first)
  labels(layers)
  expect(first).not.toHaveBeenCalled()
  adding('b', second)
  labels(layers)
  expect(first.mock.calls.flat()).toEqual(['Another extension adds “pin” too, and that one counts.', 'Another extension adds “copy” too, and that one counts.'])
  expect(second).not.toHaveBeenCalled()
})

it('gives the same list until something changes, and says when', () => {
  const layers = start()
  const heard = vi.fn()
  layers.subscribe(heard)
  const [before, notices] = [layers.read(messageActionsFacet, ROOM), layers.read(noticesFacet, ROOM)]
  expect(layers.read(messageActionsFacet, ROOM)).toBe(before)
  layers.set('one', theirs, {contributions: [messageActionsFacet.of(action('pin'))], changes: []})
  expect(heard).toHaveBeenCalledOnce()
  expect(layers.read(messageActionsFacet, ROOM)).not.toBe(before)
  expect(layers.read(noticesFacet, ROOM), 'what it doesn’t concern stays').toBe(notices)
})
