import {readdirSync, readFileSync} from 'node:fs'
import {expect, it, vi} from 'vitest'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'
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

it.each([GUIDE, ...files])('%s starts, and all that it changes is there', path => {
  const extension = new Function(codeIn(path).replace('export default', 'return'))() as Extension
  const [tell, onBroken] = [vi.fn(), vi.fn()]
  const guard = createGuard({onlyIn: ROOM, watched: act => act(), tell, onSlow: () => {}, onBroken})
  const layers = createLayers(resolveFacetRuntimeSync(features))
  layers.set('one', {kind: 'room', rooms: [ROOM]}, bring(extension, 'room', guard, tell))
  for (const point of Object.values(POINTS)) layers.read(point, ROOM)
  expect(tell.mock.calls).toEqual([])
  expect(onBroken).not.toHaveBeenCalled()
})
