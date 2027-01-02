import {expect, it, vi} from 'vitest'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '@/features'
import {actionsFacet, type ShortcutKeys, type WritingAction} from './extensionPoints'
import {bind, pressed} from './shortcuts/bind'
import {parseKeys} from './shortcuts/keys'
import {shellShortcuts} from './shortcuts/shell'

const runtime = resolveFacetRuntimeSync([...features, shellShortcuts])
const all = runtime.read(actionsFacet).flatMap(action => ('keys' in action && action.keys ? [{id: action.id, keys: typeof action.keys === 'string' ? [action.keys] : action.keys}] : []))

/** Which of them it is depends on where someone is, or on which message. */
const SHARED = [['close', 'mark-read', 'to-newest', 'back-to-writing'], ['edit', 'edit-caption'], ['pin', 'unpin'], ['list-up', 'message-above', 'to-messages', 'previous-result'], ['list-down', 'message-below', 'next-result']]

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
  /** Without ⌘, and with it. */
  const usersOfArrowUp = (keys: readonly ShortcutKeys[]) => {
    const bound = bind({actions: runtime.read(actionsFacet), keys}, {actions: [], keys: []}, true)
    return [false, true].map(metaKey => pressed(bound, {key: 'ArrowUp', code: 'ArrowUp', metaKey, ctrlKey: false, altKey: false, shiftKey: false}, true)
      .find(({action}) => action.about === 'writing')?.action.id)
  }
  expect(usersOfArrowUp([])).toEqual(['to-messages', 'edit-last'])
  expect(usersOfArrowUp([{id: 'edit-last', keys: 'ArrowUp'}])[0], 'what’s for getting around goes first').toBe('to-messages')
  expect(usersOfArrowUp([{id: 'edit-last', keys: 'ArrowUp'}, {id: 'to-messages', keys: 'Mod+ArrowUp'}])).toEqual(['edit-last', 'to-messages'])
})

it('editing your last message never begins over what’s in the text box', () => {
  const chat = standIn({messages: () => [{mine: true, kind: 'm.text', body: 'one'}], changes: {canEdit: () => true}})
  const editLast = runtime.read(actionsFacet).find(({id}) => id === 'edit-last') as WritingAction
  const applies = (text: string, mode: string | null) => editLast.applies!({writing: {text, start: 0, end: 0, mode}, roomId: '!a:x', threadId: null, chat})
  expect([applies('', null), applies('a draft', null), applies('', 'reply')]).toEqual([true, false, false])
})

it('edits the last message of one’s own', async () => {
  const say = (body: string, mine = true) => ({id: body, mine, kind: 'm.text', body, caption: null, content: {html: null}})
  const chat = standIn({messages: () => [say('one'), say('two'), say('three', false)], changes: {canEdit: () => true, losesFormatting: () => false}})
  const editLast = runtime.read(actionsFacet).find(({id}) => id === 'edit-last') as WritingAction
  const compose = vi.fn()
  await editLast.run({writing: {text: '', start: 0, end: 0, mode: null}, roomId: '!a:x', threadId: null, chat, compose} as unknown as Parameters<typeof editLast.run>[0])
  expect(compose).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({id: 'edit', text: 'two'}))
})

it('the Delete key deletes the message that has the focus', () => {
  const bound = bind({actions: runtime.read(actionsFacet), keys: []}, {actions: [], keys: []}, true)
  expect(pressed(bound, {key: 'Delete', code: 'Delete', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false}, false).map(({action}) => `${action.about} ${action.id}`)).toEqual(['message delete'])
})

it.each([
  ['American', "'", 'Quote', false, 'point-to-change'],
  ['German, on the same key', 'ä', 'Quote', false, 'point-to-change'],
  ['German, by the sign', "'", 'Backslash', true, 'point-to-change'],
  ['French, on the same key', 'ù', 'Quote', false, 'point-to-change'],
  ['French, where the sign is on the 4', "'", 'Digit4', false, 'chat-4'],
  ['Spanish', "'", 'Minus', false, 'point-to-change'],
  ['Russian', 'э', 'Quote', false, 'point-to-change'],
  ['an accent that waits for its letter', 'Dead', 'Quote', false, 'point-to-change'],
  ['Turkish, where that key is the i', 'i', 'Quote', false, 'italic'],
])('⌘’ points at something on a keyboard that’s %s', (_, key, code, shiftKey, expected) => {
  const bound = bind({actions: runtime.read(actionsFacet), keys: []}, {actions: [], keys: []}, true)
  expect(pressed(bound, {key, code, metaKey: true, ctrlKey: false, altKey: false, shiftKey}, true)[0]?.action.id).toBe(expected)
})
