import {beforeEach, expect, it, vi} from 'vitest'
import {resolveFacetRuntimeSync, type AppExtension} from '@/facets/facet.js'
import {actionsFacet, change as changeOwn, newMessagesFacet, noticesFacet, type Action, type MessageAction, type PersonAction, type RoomAction, type Subjects, type Which} from '../extensionPoints'
import {createGuard} from './guard'
import {createLayers, type Change, type Reach} from './layers'

const [ROOM, OTHER] = ['!a:x', '!b:x']
const plain = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
const action = (id: string, label = id): MessageAction => ({id, about: 'message', label, run: () => {}})
const own = [
  actionsFacet.of(action('copy')),
  actionsFacet.of({...action('warn'), fixed: true}),
  actionsFacet.of(action('late'), {precedence: 1}),
]
const start = () => createLayers(resolveFacetRuntimeSync(own))
type Layers = ReturnType<typeof start>
const labels = (layers: Layers, roomId: string | null = ROOM) => layers.read(actionsFacet, roomId).map(({label}) => label as string)
const theirs: Reach = {kind: 'room', rooms: [ROOM]}
const yours: Reach = {kind: 'person', rooms: null}
const tell = vi.fn()
beforeEach(() => tell.mockClear())
const change = (id: Which, how: Change['how'], guard = plain): Change => ({point: actionsFacet, which: id, how, guard, tell})
const relabel = (label: string) => (original: object) => ({...original, label})

it('shows what a room’s extension adds in that room only, and nothing once it’s gone', () => {
  const layers = start()
  layers.set('one', theirs, {contributions: [actionsFacet.of(action('pin'))], changes: []})
  expect(labels(layers)).toEqual(['copy', 'warn', 'pin', 'late'])
  expect(labels(layers, OTHER)).toEqual(['copy', 'warn', 'late'])
  expect(labels(layers, null)).toEqual(['copy', 'warn', 'late'])
  layers.drop('one')
  expect(labels(layers)).toEqual(['copy', 'warn', 'late'])
})

it('puts yours after the room’s, whichever came first', () => {
  const layers = start()
  layers.set('mine', yours, {contributions: [actionsFacet.of(action('copy', 'mine'))], changes: [change('late', relabel('mine too'))]})
  layers.set('room', theirs, {contributions: [actionsFacet.of(action('copy', 'theirs'))], changes: [change('late', relabel('theirs'))]})
  expect(labels(layers)).toEqual(['mine', 'warn', 'mine too'])
})

it('replaces in place, also what comes after the others', () => {
  const layers = start()
  layers.set('one', theirs, {contributions: [actionsFacet.of(action('late', 'sooner')), actionsFacet.of(action('new'))], changes: []})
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
  layers.set('one', yours, {contributions: [{...actionsFacet.of(action('warn', 'nothing to see')), tell}], changes: [change('warn', () => null)]})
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
  expect(layers.read(actionsFacet, ROOM).map(({id}) => id)).toEqual(['copy', 'warn', 'late'])
})

it('changes one only once, so that what’s on the screen stays there when another extension comes or goes', () => {
  const how = vi.fn(relabel('Copy it'))
  const layers = start()
  layers.set('one', theirs, {contributions: [], changes: [change('copy', how)]})
  const [before] = layers.read(actionsFacet, ROOM)
  layers.set('two', theirs, {contributions: [actionsFacet.of(action('pin'))], changes: []})
  expect(layers.read(actionsFacet, ROOM)[0]).toBe(before)
  expect(how).toHaveBeenCalledOnce()
})

it('guards what a change brings, but not what it leaves as it was', async () => {
  const run = vi.fn()
  const watched = vi.fn(act => act() as never)
  const guard = createGuard({onlyIn: null, watched, tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const layers = createLayers(resolveFacetRuntimeSync([actionsFacet.of({...action('copy'), run})]))
  layers.set('one', theirs, {contributions: [], changes: [change('copy', relabel('Copy it'), guard)]})
  expect(layers.read(actionsFacet, ROOM)[0].run).toBe(run)
  layers.set('one', theirs, {contributions: [], changes: [change('copy', original => ({...original, run: () => {}}), guard)]})
  const [changed] = layers.read(actionsFacet, ROOM)
  watched.mockClear()
  await changed.run({} as never)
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
  const layers = createLayers(resolveFacetRuntimeSync([actionsFacet.of({...action('copy'), applies})]))
  layers.set('one', theirs, {contributions: [], changes: [change('copy', original => ({...original, applies: () => { throw new Error('no') }}))]})
  expect(layers.read(actionsFacet, ROOM)[0].applies!({} as never)).toBe(true)
  expect(applies).toHaveBeenCalledOnce()
  warn.mockRestore()
})

it('goes by the name of an extension, not by which one started first', () => {
  const layers = start()
  for (const key of ['b', 'a']) layers.set(key, theirs, {contributions: [actionsFacet.of(action('pin', key))], changes: []})
  expect(labels(layers)).toContain('b')
  expect(labels(layers)).not.toContain('a')
})

it('lets an extension change what another one adds, whichever name comes first', () => {
  for (const [adds, changes] of [['a', 'b'], ['b', 'a']]) {
    const layers = start()
    layers.set(adds, theirs, {contributions: [actionsFacet.of(action('pin'))], changes: []})
    layers.set(changes, theirs, {contributions: [], changes: [change('pin', relabel('Pin it'))]})
    expect(labels(layers)).toContain('Pin it')
  }
})

it('counts yours in the rooms you named, and nowhere else, after what the room says', () => {
  const layers = start()
  layers.set('mine', {kind: 'person', rooms: [ROOM]}, {contributions: [actionsFacet.of(action('copy', 'mine'))], changes: []})
  layers.set('room', theirs, {contributions: [actionsFacet.of(action('copy', 'theirs'))], changes: []})
  expect([ROOM, OTHER, null].map(roomId => labels(layers, roomId)[0])).toEqual(['mine', 'copy', 'copy'])
})

it('doesn’t let a place that an extension asks for come before what wins over it', () => {
  const layers = start()
  layers.set('room', theirs, {contributions: [actionsFacet.of(action('new', 'theirs'), {precedence: 5})], changes: []})
  layers.set('mine', yours, {contributions: [actionsFacet.of(action('newer', 'mine'))], changes: []})
  expect(labels(layers).filter(label => ['mine', 'theirs'].includes(label))).toEqual(['theirs', 'mine'])
})

it('says when there’s nothing to change', () => {
  const layers = start()
  layers.set('one', theirs, {contributions: [], changes: [change('coppy', relabel('x'))]})
  expect(labels(layers)).toEqual(['copy', 'warn', 'late'])
  expect(tell).toHaveBeenCalledWith('There’s no “coppy” that it could change.')
})

it('knows which points an extension has a hand in, also if it only changes what’s there', () => {
  const layers = start()
  layers.set('one', theirs, {contributions: [noticesFacet.of({id: 'n', Component: () => null})], changes: [change('copy', relabel('x'))]})
  expect([noticesFacet, actionsFacet, newMessagesFacet].map(point => layers.brings('one', point))).toEqual([true, true, false])
  expect(layers.brings('two', noticesFacet)).toBe(false)
})

it('forgets what an extension brought before when it brings something else', () => {
  const layers = start()
  layers.set('one', theirs, {contributions: [actionsFacet.of(action('pin'))], changes: []})
  expect(labels(layers)).toContain('pin')
  layers.set('one', theirs, {contributions: [noticesFacet.of({id: 'n', Component: () => null})], changes: []})
  expect(labels(layers)).not.toContain('pin')
})

it('tells an extension when another one has the same id, but not when it takes the place of achat’s', () => {
  const layers = start()
  const adding = (key: string, tell: Change['tell']) => layers.set(key, theirs, {contributions: ['pin', 'copy'].map(id => ({...actionsFacet.of(action(id, key)), tell})), changes: []})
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
  const [before, notices] = [layers.read(actionsFacet, ROOM), layers.read(noticesFacet, ROOM)]
  expect(layers.read(actionsFacet, ROOM)).toBe(before)
  layers.set('one', theirs, {contributions: [actionsFacet.of(action('pin'))], changes: []})
  expect(heard).toHaveBeenCalledOnce()
  expect(layers.read(actionsFacet, ROOM)).not.toBe(before)
  expect(layers.read(noticesFacet, ROOM), 'what it doesn’t concern stays').toBe(notices)
})

const leave: RoomAction = {id: 'leave', about: 'room', label: 'Leave', run: () => {}}
const kick: PersonAction = {id: 'kick', about: 'person', label: 'Remove', run: () => {}}
const combined = (actions: readonly Action[]) => resolveFacetRuntimeSync(actions.map(each => actionsFacet.of(each))).read(actionsFacet).map(({label}) => label)
const startWithAll = (...more: AppExtension[]) => createLayers(resolveFacetRuntimeSync([own, actionsFacet.of(leave), actionsFacet.of(kick), more]))

it('tells apart what’s about something else, also with the same id, whoever adds it', () => {
  const layers = startWithAll()
  layers.set('one', theirs, {contributions: [{...actionsFacet.of(action('leave', 'theirs')), tell}, {...actionsFacet.of(action('todo', 'their todo')), tell}], changes: []})
  layers.set('mine', yours, {contributions: [{...actionsFacet.of({...leave, id: 'todo', label: 'my todo'}), tell}], changes: []})
  expect(labels(layers)).toEqual(['copy', 'warn', 'Leave', 'Remove', 'theirs', 'their todo', 'my todo', 'late'])
  expect(tell).not.toHaveBeenCalled()
  expect(combined([action('x', 'a'), {...leave, id: 'x', label: 'b'}])).toEqual(['a', 'b'])
})

it('lets only a person’s own extension take the place of what only those may use', () => {
  const layers = startWithAll()
  const go = {...leave, label: 'Go'}
  layers.set('one', theirs, {contributions: [{...actionsFacet.of(go), tell}], changes: []})
  expect(labels(layers)).toContain('Leave')
  expect(tell.mock.calls).toEqual([['“leave” can’t be replaced.']])
  layers.drop('one')
  layers.set('mine', yours, {contributions: [actionsFacet.of(go)], changes: []})
  expect(labels(layers)).toContain('Go')
})

it('keeps achat’s action also if one extension replaced it and another adds something else with its id', () => {
  const layers = startWithAll()
  layers.set('a', yours, {contributions: [{...actionsFacet.of({...leave, label: 'Go'}), tell}], changes: []})
  layers.set('b', yours, {contributions: [{...actionsFacet.of(action('leave', 'Leave it')), tell}], changes: []})
  expect(labels(layers).filter(label => ['Go', 'Leave it'].includes(label))).toEqual(['Go', 'Leave it'])
})

it('changes by an id everything with it that the extension may change', () => {
  const after = (reach: Reach) => {
    const layers = startWithAll(actionsFacet.of(action('leave', 'Leave it')))
    layers.set('one', reach, {contributions: [], changes: [change('leave', original => ({...original, label: 'changed'}))]})
    return labels(layers).filter(label => !['copy', 'warn', 'late', 'Remove'].includes(label))
  }
  expect(after(theirs)).toEqual(['Leave', 'changed'])
  expect(after(yours)).toEqual(['changed', 'changed'])
  expect(tell).not.toHaveBeenCalled()
})

it('lets only a person’s own extension change what only those may use, and none make it something else', () => {
  const layers = startWithAll()
  layers.set('one', theirs, {contributions: [], changes: [change('leave', relabel('Go'))]})
  expect(labels(layers)).toContain('Leave')
  expect(tell.mock.calls).toEqual([['“leave” can’t be changed.']])
  layers.drop('one')
  layers.set('mine', yours, {contributions: [], changes: [change('leave', relabel('Go')), change('copy', original => ({...original, about: 'room'}))]})
  expect(labels(layers)).toContain('Go')
  expect(layers.read(actionsFacet, ROOM).find(({id}) => id === 'copy')?.about).toBe('message')
  expect(tell).toHaveBeenLastCalledWith('It couldn’t change “copy”: it can’t become something else')
})

it('changes many at once, but only those that it could change one by one', () => {
  const marked = (original: object) => ({...original, label: `${(original as MessageAction).label}!`})
  const after = (reach: Reach, which: Which) => {
    const layers = startWithAll()
    layers.set('one', reach, {contributions: [], changes: [change(which, marked)]})
    return labels(layers).join()
  }
  expect(after(theirs, '*')).toBe('copy!,warn,Leave,Remove,late!')
  expect(after(yours, '*')).toBe('copy!,warn,Leave!,Remove!,late!')
  expect(after(theirs, {about: 'message'})).toBe('copy!,warn,Leave,Remove,late!')
  expect(after(yours, {about: 'room'})).toBe('copy,warn,Leave!,Remove,late')
  expect(tell).not.toHaveBeenCalled()
  expect(after(theirs, {about: 'room'})).toBe('copy,warn,Leave,Remove,late')
  expect(after(yours, {about: 'weather'})).toBe('copy,warn,Leave,Remove,late')
  expect(tell.mock.calls).toEqual([['“about: room” can’t be changed.'], ['There’s no “about: weather” that it could change.']])
})

it('changes with achat’s own features first, also what’s fixed, and each gets what the one before made of it', () => {
  const adding = (sign: string) => (original: Action) => ({...original, label: `${original.label as string}${sign}`})
  const layers = startWithAll(
    changeOwn(actionsFacet, 'warn', adding('1')), changeOwn(actionsFacet, {about: 'message'}, adding('2')), changeOwn(actionsFacet, 'kick', () => null), changeOwn(actionsFacet, 'copy', adding('0'), {precedence: -1}),
  )
  expect(labels(layers, null)).toEqual(['copy02', 'warn12', 'Leave', 'late2'])
  layers.set('mine', yours, {contributions: [], changes: [change('*', original => adding('4')(original as Action))]})
  layers.set('room', theirs, {contributions: [], changes: [change('*', original => adding('3')(original as Action))]})
  expect(labels(layers)).toEqual(['copy0234', 'warn12', 'Leave4', 'late234'])
  expect(layers.read(actionsFacet, ROOM).find(({id}) => id === 'warn')).toMatchObject({fixed: true, about: 'message'})
  const unfixing = startWithAll(changeOwn(actionsFacet, 'warn', ({id, about, label, run}: MessageAction) => ({id: `${id}!`, about, label, run})))
  expect(unfixing.read(actionsFacet).find(({id}) => id === 'warn'), 'not even by leaving it out').toMatchObject({fixed: true})
  expect(layers.read(actionsFacet, ROOM)).toBe(layers.read(actionsFacet, ROOM))
})

it('counts only an extension’s own time against it, not that of what it changes', () => {
  const onSlow = vi.fn()
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow, onBroken: () => {}})
  const layers = createLayers(resolveFacetRuntimeSync([actionsFacet.of({...action('copy'), applies: () => { now += 500; return true }})]))
  let [own, ownAfter] = [0, 0]
  const around = (original: object) => ({...original, applies: (at: Subjects['message']) => {
    now += own
    const answer = (original as MessageAction).applies!(at)
    now += ownAfter
    return answer
  }})
  layers.set('one', yours, {contributions: [], changes: [change('copy', around, guard), change('copy', around, guard)]})
  const ask = () => (layers.read(actionsFacet, ROOM)[0] as MessageAction).applies!({} as never)
  for (let i = 0; i < 3; i++) expect(ask()).toBe(true)
  expect(onSlow).not.toHaveBeenCalled()
  own = 75 // twice, because it’s around itself
  ownAfter = 75
  for (let i = 0; i < 2; i++) ask()
  expect(onSlow).toHaveBeenCalledOnce()
  vi.restoreAllMocks()
})

it('doesn’t go on listing keys by achat’s words once an extension gave the action others', () => {
  const search = actionsFacet.of({...action('search', 'Search'), listedAs: 'Search. Again: the browser’s own'})
  const listedAs = (how: (original: object) => object) => {
    const layers = startWithAll(search)
    layers.set('one', theirs, {contributions: [], changes: [change('search', how)]})
    return (layers.read(actionsFacet, ROOM).find(({id}) => id === 'search') as MessageAction).listedAs
  }
  expect(listedAs(relabel('Search the wiki'))).toBeUndefined()
  expect(listedAs(original => ({...original, label: 'Search the wiki', listedAs: 'The wiki'}))).toBe('The wiki')
  expect(listedAs(original => ({...original, run: () => {}}))).toBe('Search. Again: the browser’s own')
})

it('counts it against an extension if it asks the same again and again', () => {
  const onSlow = vi.fn()
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow, onBroken: () => {}})
  const layers = createLayers(resolveFacetRuntimeSync([actionsFacet.of({...action('copy'), applies: () => { now += 1; return true }})]))
  layers.set('one', yours, {contributions: [], changes: [change('copy', original => ({...original, applies: (at: Subjects['message']) => {
    for (let i = 0; i < 800; i++) (original as MessageAction).applies!(at)
    return true
  }}), guard)]})
  for (let i = 0; i < 2; i++) (layers.read(actionsFacet, ROOM)[0] as MessageAction).applies!({} as never)
  expect(onSlow).toHaveBeenCalledOnce()
  vi.restoreAllMocks()
})
