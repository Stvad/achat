import {expect, it} from 'vitest'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'
import {actionsAbout} from './actions'
import {mainShortcutsFacet, actionsFacet, shortcutsFacet} from './extensionPoints'
import {parseKeys} from './shortcuts/keys'
import {shellShortcuts} from './shortcuts/shell'

const runtime = resolveFacetRuntimeSync([...features, shellShortcuts])
const all = [...actionsAbout(runtime.read(actionsFacet), 'message').flatMap(({id, keys}) => (keys === undefined ? [] : [{id, keys, where: 'message'}])), ...runtime.read(shortcutsFacet), ...runtime.read(mainShortcutsFacet)]
  .map(({id, keys, where = 'anywhere'}) => ({id, where, keys: typeof keys === 'string' ? [keys] : keys}))

/** Which of them it is depends on where someone is, or on which message. */
const SHARED = [['close', 'mark-read', 'back-to-writing'], ['edit', 'edit-caption'], ['list-up', 'message-above', 'edit-last'], ['list-down', 'message-below']]

it('achat’s own shortcuts have ids of their own, and keys that no other one takes', () => {
  expect(new Set(all.map(({id}) => id)).size).toBe(all.length)
  for (const mac of [true, false]) {
    const users = new Map<string, string[]>()
    for (const {id, keys} of all) {
      const combinations = keys.map(each => {
        const combination = parseKeys(each, mac)
        expect(combination, each).not.toBeNull()
        return JSON.stringify(combination)
      })
      for (const name of new Set(combinations)) {
        users.set(name, [...users.get(name) ?? [], id])
      }
    }
    const clashes = [...users.values()].filter(ids => ids.length > 1 && !SHARED.some(shared => ids.every(id => shared.includes(id))))
    expect(clashes).toEqual([])
  }
})
