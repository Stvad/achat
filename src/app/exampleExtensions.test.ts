import {readdirSync, readFileSync} from 'node:fs'
import {expect, it, vi} from 'vitest'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'
import type {Means} from './extensionPoints'
import {createGuard} from './extensions/guard'
import {createLayers} from './extensions/layers'
import {bring, POINTS, type Extension} from './extensions/offer'

// Whoever writes an extension, Claude included, begins with these. With an old name in one, theirs wouldn't start.

const [ROOM, GUIDE] = ['!a:x', 'docs/writing-extensions.md']
const files = readdirSync('extensions').filter(name => name.endsWith('.js')).map(name => `extensions/${name}`)
const codeIn = (path: string) => {
  const text = readFileSync(path, 'utf8')
  return path === GUIDE ? /```js\n(.*?)```/s.exec(text)![1] : text
}

/** Those that only a person's own can do. */
const OWN = ['extensions/arrows.js', 'extensions/quiet-groups.js']

it.each([GUIDE, ...files])('%s starts, and all that it changes is there', path => {
  const kind = OWN.includes(path) ? 'person' : 'room'
  const extension = new Function(codeIn(path).replace('export default', 'return'))() as Extension
  const [tell, onBroken] = [vi.fn(), vi.fn()]
  const guard = createGuard({onlyIn: ROOM, watched: act => act(), tell, onSlow: () => {}, onBroken})
  const layers = createLayers(resolveFacetRuntimeSync(features))
  layers.set('one', {kind, rooms: [ROOM]}, bring(extension, kind, guard, tell, [ROOM]))
  for (const point of Object.values(POINTS)) layers.read(point, ROOM)
  expect(tell.mock.calls).toEqual([])
  expect(onBroken).not.toHaveBeenCalled()
})

it('arrows.js leaves code, addresses and longer signs alone', () => {
  const extension = new Function(codeIn('extensions/arrows.js').replace('export default', 'return'))() as (achat: object) => {words: (typed: string) => string}
  const {words} = extension({beforeSendingFacet: {of: (one: object) => one}})
  expect(words('a -> b <- c... `x -> y` https://x.org/a...b --> <-> .... ')).toBe('a → b ← c… `x -> y` https://x.org/a...b --> <-> .... ')
  expect(words('```\na -> b\n``` -> c ```\n...')).toBe('```\na -> b\n``` → c ```\n...')
  expect(words('````\n```\na -> b\n```\n```` -> ``c -> d`` www.x.org/a...b HTTPS://x.org/...')).toBe('````\n```\na -> b\n```\n```` → ``c -> d`` www.x.org/a...b HTTPS://x.org/...')
})

it('shortcuts.js says that one is on one’s way, and quotes every line of a message', async () => {
  interface Given {id: string; run?: (at: object) => unknown}
  const extension = new Function(codeIn('extensions/shortcuts.js').replace('export default', 'return'))() as (achat: object) => Given[]
  const point = {of: (one: Given) => one}
  const run = (id: string, at: object) => extension({actionsFacet: point, shortcutKeysFacet: point}).find(each => each.id === id)!.run!(at)
  const sendText = vi.fn(async () => {})
  await run('example/on-my-way', {chat: standIn({sendText}), roomId: ROOM})
  expect(sendText).toHaveBeenCalledExactlyOnceWith(ROOM, {body: 'on my way'})
  const means: Pick<Means['message'], 'write'> = {write: vi.fn()}
  await run('example/quote', {message: {body: 'one\ntwo'}, ...means})
  expect(means.write).toHaveBeenCalledExactlyOnceWith('> one\n> two\n\n')
})
