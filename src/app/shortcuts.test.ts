import {expect, it} from 'vitest'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'
import {actionsFacet} from './extensionPoints'
import {bind, pressed} from './shortcuts/bind'
import {parseKeys} from './shortcuts/keys'
import {shellShortcuts} from './shortcuts/shell'

const runtime = resolveFacetRuntimeSync([...features, shellShortcuts])
const all = runtime.read(actionsFacet).flatMap(action => ('keys' in action && action.keys ? [{id: action.id, keys: typeof action.keys === 'string' ? [action.keys] : action.keys}] : []))

/** Which of them it is depends on where someone is, or on which message. */
const SHARED = [['close', 'mark-read', 'to-newest', 'back-to-writing'], ['edit', 'edit-caption'], ['pin', 'unpin'], ['list-up', 'message-above', 'to-messages'], ['list-down', 'message-below']]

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

it('somebody can have the arrow up edit their last message, with keys of their own', () => {
  const actions = runtime.read(actionsFacet)
  const firstFor = (keys: Parameters<typeof bind>[0]['keys'], metaKey = false) =>
    pressed(bind({actions, keys}, {actions: [], keys: []}, true), {key: 'ArrowUp', code: 'ArrowUp', metaKey, ctrlKey: false, altKey: false, shiftKey: false}, true)
      .find(({action}) => action.about === 'writing')?.action.id
  expect([firstFor([]), firstFor([], true)]).toEqual(['to-messages', 'edit-last'])
  const swapped = [{id: 'edit-last', keys: 'ArrowUp'}, {id: 'to-messages', keys: 'Mod+ArrowUp'}]
  expect([firstFor(swapped), firstFor(swapped, true)]).toEqual(['edit-last', 'to-messages'])
})
