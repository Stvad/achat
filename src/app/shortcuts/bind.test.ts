import {beforeEach, expect, it, vi} from 'vitest'
import type {Message} from '@/chat/api'
import type {Shortcut, ShortcutKeys, ShortcutPlace} from '../extensionPoints'
import {bind, pick, pressed as having} from './bind'
import type {Press} from './keys'

beforeEach(() => { vi.spyOn(console, 'warn').mockReset() })

const shortcut = (id: string, keys: Shortcut['keys'], more: Partial<Shortcut> = {}): Shortcut => ({id, label: id, keys, run: () => {}, ...more})
const press = (keys: string): Press => {
  const parts = keys.split('+')
  const key = parts.pop()!
  const [metaKey, altKey, shiftKey] = ['Mod', 'Alt', 'Shift'].map(part => parts.includes(part))
  return {key, code: `Key${key.toUpperCase()}`, metaKey, altKey, shiftKey, ctrlKey: false}
}
const place = (at: object = {}) => ({roomId: '!a:x', chat: {room: () => ({invited: false})}, message: null, writing: null, ...at}) as unknown as ShortcutPlace
const [ON_MESSAGE, WRITING] = [place({message: {} as Message}), place({writing: {} as ShortcutPlace['writing']})]
const setUp = (own: Shortcut[], {keys = [], room = [], roomKeys = []}: {keys?: ShortcutKeys[]; room?: Shortcut[]; roomKeys?: ShortcutKeys[]} = {}) => {
  const all = bind({shortcuts: own, keys}, {shortcuts: room, keys: roomKeys}, true)
  return {all, pressed: (keys: string | Press, at = place()) => {
    const found = pick(having(all, typeof keys === 'string' ? press(keys) : keys, true), at)
    return found && `${found.id}${found.ofRoom ? ' of the room' : ''}`
  }}
}

it('a letter alone does something only on a message, whoever says otherwise', () => {
  const {pressed} = setUp([shortcut('edit', 'e', {where: 'message'}), shortcut('eager', 'x'), shortcut('greedy', ['Alt+l', 'Mod+l'], {where: 'writing'})])
  expect([pressed('e', ON_MESSAGE), pressed('e'), pressed('e', WRITING)]).toEqual(['edit', null, null])
  expect([pressed('x'), pressed('x', ON_MESSAGE), pressed('x', WRITING)]).toEqual([null, null, null])
  expect([pressed('Alt+l', WRITING), pressed('Mod+l', WRITING), pressed('Mod+l')]).toEqual([null, 'greedy', null])
})

it('of two for the same keys, the later one goes first, and the other one where that doesn’t apply', () => {
  let applies = true
  const {pressed} = setUp([shortcut('close', 'Escape'), shortcut('cancel', 'Escape', {applies: () => applies})])
  expect(pressed('Escape')).toBe('cancel')
  applies = false
  expect(pressed('Escape')).toBe('close')
})

it('one that can’t judge where it is doesn’t keep the others from their keys', () => {
  const {pressed} = setUp([shortcut('fine', 'Mod+b'), shortcut('broken', 'Mod+b', {applies: () => { throw new Error('oops') }})])
  expect(pressed('Mod+b')).toBe('fine')
})

it('other keys take the place of the first ones, and none turn it off', () => {
  const {pressed} = setUp([shortcut('bold', 'Mod+b'), shortcut('italic', 'Mod+i')], {keys: [{id: 'bold', keys: ['Mod+j', 'Mod+m']}, {id: 'italic', keys: []}]})
  expect(['Mod+b', 'Mod+j', 'Mod+m', 'Mod+i'].map(keys => pressed(keys))).toEqual([null, 'bold', 'bold', null])
})

it('a room’s extension can add, replace and move what isn’t for getting around', () => {
  const {pressed} = setUp([shortcut('bold', 'Mod+b'), shortcut('files', 'Mod+o')], {
    room: [shortcut('bold', 'Mod+b'), shortcut('wave', 'Mod+w')], roomKeys: [{id: 'files', keys: 'Mod+p'}],
  })
  expect(['Mod+b', 'Mod+w', 'Mod+p', 'Mod+o'].map(keys => pressed(keys))).toEqual(['bold of the room', 'wave of the room', 'files', null])
})

it('it can’t take the ways out of its room: not by name, not by keys, not by moving them, and not by saying it’s one', () => {
  const {pressed, all} = setUp([shortcut('jump', 'Mod+k', {always: true})], {
    room: [shortcut('jump', 'Mod+k'), shortcut('mine', ['Mod+k', 'Mod+y'], {always: true})], roomKeys: [{id: 'jump', keys: []}],
  })
  expect([pressed('Mod+k'), pressed('Mod+y')]).toEqual(['jump', 'mine of the room'])
  expect(all.filter(({always}) => always).map(({id}) => id)).toEqual(['jump'])
})

it('the person’s own keys for those hold in every room', () => {
  const {pressed} = setUp([shortcut('jump', 'Mod+k', {always: true})], {keys: [{id: 'jump', keys: 'Mod+t'}], room: [shortcut('mine', 'Mod+t')]})
  expect([pressed('Mod+t'), pressed('Mod+k')]).toEqual(['jump', null])
})

it('a room’s come before the app’s for the same keys, and keys that someone chose before those a shortcut came with', () => {
  const all = [shortcut('bold', 'Mod+b'), shortcut('strike', 'Mod+x')]
  expect(setUp(all, {room: [shortcut('mine', 'Mod+x')]}).pressed('Mod+x')).toBe('mine of the room')
  expect(setUp(all, {keys: [{id: 'bold', keys: 'Mod+x'}]}).pressed('Mod+x')).toBe('bold')
  expect(setUp(all, {roomKeys: [{id: 'bold', keys: 'Mod+x'}]}).pressed('Mod+x')).toBe('bold')
})

it('a room can’t take the keys that every page needs, except on a message', () => {
  const keys = ['Enter', 'ArrowDown', 'Escape', 'Shift+Enter', 'Alt+ArrowDown', 'F2']
  const {all} = setUp([], {room: [shortcut('greedy', keys), shortcut('polite', keys, {where: 'message'})]})
  expect(all.map(({combinations}) => combinations.length)).toEqual([6, 2])
  // Nor by giving them to one of achat's.
  expect(setUp([shortcut('bold', 'Mod+b', {where: 'writing'})], {roomKeys: [{id: 'bold', keys: ['ArrowLeft', 'Mod+m']}]}).all[0].combinations).toHaveLength(1)
  expect(setUp([shortcut('trap', 'Tab', {where: 'message'})]).all[0].combinations).toEqual([])
})

it('says that a room’s shortcut has no keys where the way out has them', () => {
  const {all} = setUp([shortcut('jump', 'Mod+k', {always: true})], {room: [shortcut('mine', 'Mod+k')]})
  expect(all.map(({id, combinations}) => [id, combinations.length])).toEqual([['jump', 1], ['mine', 0]])
})

it('exactly those keys go before what a sign on another keyboard shares with them', () => {
  const {pressed} = setUp([shortcut('list', 'Mod+/', {always: true}), shortcut('numbers', 'Mod+Shift+7', {where: 'writing'})])
  const german = {key: '/', code: 'Digit7', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true}
  expect([pressed(german, WRITING), pressed(german)]).toEqual(['numbers', 'list'])
})

it('what’s about a conversation needs one that the person is in', () => {
  const {pressed} = setUp([shortcut('files', 'Mod+o', {where: 'conversation'})])
  expect([place(), place({roomId: null}), place({chat: {room: () => ({invited: true})}}), place({chat: {room: () => null}})].map(at => pressed('Mod+o', at))).toEqual(['files', null, null, null])
})

it('says which keys can’t be any, and goes on with the rest', () => {
  const {all} = setUp([shortcut('odd', ['Cmd+K', 'Mod+k', 'Ctrl+k', 'Mod+k', 'Hm+K'])])
  expect(all[0].combinations).toHaveLength(2)
  expect(vi.mocked(console.warn).mock.calls).toEqual([['“Cmd+K” can’t be the keys of the shortcut “odd”'], ['“Hm+K” can’t be the keys of the shortcut “odd”']])
})
