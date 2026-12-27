import {beforeEach, describe, expect, it, vi} from 'vitest'
import type {About, Action, Fixed, ShortcutKeys, Writing} from '../extensionPoints'
import {bind, pick, pressed as having, type KeyAction} from './bind'
import type {Press} from './keys'
import type {Here} from './place'

beforeEach(() => { vi.spyOn(console, 'warn').mockReset() })

type Own = KeyAction
const shortcut = (id: string, keys: Own['keys'], more: {about?: About; applies?: () => boolean} = {}) => ({about: 'openRoom', id, label: id, keys, run: () => {}, ...more}) as Own
const press = (keys: string): Press => {
  const parts = keys.split('+')
  const key = parts.pop()!
  const [metaKey, altKey, shiftKey] = ['Mod', 'Alt', 'Shift'].map(part => parts.includes(part))
  return {key, code: `Key${key.toUpperCase()}`, metaKey, altKey, shiftKey, ctrlKey: false}
}
const JOINED = {room: () => ({invited: false}), messages: () => [{id: 'one'}]}
const place = (at: object = {}) => ({roomId: '!a:x', threadId: null, chat: JOINED, messageChat: JOINED, wholeChat: JOINED, messageId: null, writing: null, rooms: [], means: {}, ...at}) as unknown as Here
const [ON_MESSAGE, WRITING] = [place({messageId: 'one'}), place({writing: {} as Writing})]
const setUp = (own: Own[], {main = [], keys = [], room = [], roomKeys = [], before}: {before?: Own[]; main?: Own[]; keys?: ShortcutKeys[]; room?: Own[]; roomKeys?: ShortcutKeys[]} = {}) => {
  const fixed = main.map((action): Action & Fixed => ({...action, about: 'app', fixed: true}) as Action & Fixed)
  const all = bind({actions: [...own, ...fixed], keys}, {actions: room, keys: roomKeys}, true, before)
  return {all, pressed: (keys: string | Press, at = place()) => {
    const found = pick(having(all, typeof keys === 'string' ? press(keys) : keys, true), at)
    return found && `${found.action.id}${found.ofRoom ? ' of the room' : ''}`
  }}
}
const about = (what: About) => ({about: what})

it('a letter alone does something only on a message, whoever says otherwise', () => {
  const {pressed} = setUp([shortcut('edit', 'e', about('message')), shortcut('eager', 'x'), shortcut('greedy', ['Alt+l', 'Mod+l'], about('writing'))])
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
    room: [shortcut('bold', 'Mod+b'), shortcut('wave', 'Mod+u')], roomKeys: [{id: 'files', keys: 'Mod+j'}],
  })
  expect(['Mod+b', 'Mod+u', 'Mod+j', 'Mod+o'].map(keys => pressed(keys))).toEqual(['bold of the room', 'wave of the room', 'files', null])
})

it('it can’t take the ways out of its room: not by name, not by keys, and not by moving them', () => {
  const {pressed, all} = setUp([], {
    main: [shortcut('jump', 'Mod+k')], room: [shortcut('jump', 'Mod+k'), shortcut('mine', ['Mod+k', 'Mod+u'])], roomKeys: [{id: 'jump', keys: []}],
  })
  expect([pressed('Mod+k'), pressed('Mod+u')]).toEqual(['jump', 'mine of the room'])
  expect(all.filter(({action}) => action.fixed).map(({action}) => action.id)).toEqual(['jump'])
})

it('it can’t take the keys of a way out that’s about a message or the text box, either', () => {
  const back = {...shortcut('back', 'Escape', about('message')), fixed: true} as Own
  const {pressed} = setUp([back], {roomKeys: [{id: 'back', keys: []}]})
  expect(pressed('Escape', ON_MESSAGE)).toBe('back')
})

it('the person’s own keys for those hold in every room', () => {
  const {pressed} = setUp([], {main: [shortcut('jump', 'Mod+k')], keys: [{id: 'jump', keys: 'Mod+t'}], room: [shortcut('mine', 'Mod+t')]})
  expect([pressed('Mod+t'), pressed('Mod+k')]).toEqual(['jump', null])
})

it('keys for an id are for everything with it, whatever it’s about, as far as whoever chose them may change it', () => {
  const both = [shortcut('leave', 'F8', about('message')), shortcut('leave', 'F9', about('room'))]
  const keysOf = (more: object) => setUp(both, more).all.map(({action, combinations}) => `${action.about} ${combinations.map(({key}) => key).join()}`).sort()
  expect(keysOf({roomKeys: [{id: 'leave', keys: 'F2'}]})).toEqual(['message F2', 'room F9'])
  expect(keysOf({keys: [{id: 'leave', keys: 'F2'}]})).toEqual(['message F2', 'room F2'])
})

it('keys that a person chose for an action aren’t for a room’s with the same id, unless that took its place', () => {
  const [mute, theirs] = [shortcut('mute', undefined, about('room')), shortcut('mute', 'Mod+u', about('openRoom'))]
  const keys = [{id: 'mute', keys: 'Mod+j'}]
  expect(setUp([mute], {keys, room: [theirs]}).pressed('Mod+j')).toBe('mute')
  expect(setUp([mute], {keys, room: [theirs]}).pressed('Mod+u')).toBe('mute of the room')
  expect(setUp([], {keys, room: [theirs]}).pressed('Mod+j')).toBe('mute of the room')
})

it('a room’s come before the app’s for the same keys, and keys that someone chose before those a shortcut came with', () => {
  const all = [shortcut('bold', 'Mod+b'), shortcut('strike', 'Mod+u')]
  expect(setUp(all, {room: [shortcut('mine', 'Mod+u')]}).pressed('Mod+u')).toBe('mine of the room')
  expect(setUp(all, {keys: [{id: 'bold', keys: 'Mod+u'}]}).pressed('Mod+u')).toBe('bold')
  expect(setUp(all, {roomKeys: [{id: 'bold', keys: 'Mod+u'}]}).pressed('Mod+u')).toBe('bold')
})

it('a room can’t take the keys that every page needs, except on a message', () => {
  const keys = ['Enter', 'ArrowDown', 'Escape', 'Shift+Enter', 'Alt+ArrowDown', 'F2']
  const {all} = setUp([], {room: [shortcut('greedy', keys), shortcut('polite', keys, about('message'))]})
  expect(all.map(({combinations}) => combinations.length)).toEqual([6, 2])
  // Nor by giving them to one of achat's.
  expect(setUp([shortcut('bold', 'Mod+b', about('writing'))], {roomKeys: [{id: 'bold', keys: ['ArrowLeft', 'Mod+m']}]}).all[0].combinations).toHaveLength(1)
  expect(setUp([shortcut('trap', 'Tab', about('message'))]).all[0].combinations).toEqual([])
})

it('says that a room’s shortcut has no keys where the way out has them', () => {
  const {all} = setUp([], {main: [shortcut('jump', 'Mod+k')], room: [shortcut('mine', 'Mod+k')]})
  expect(all.map(({action: {id}, combinations}) => [id, combinations.length])).toEqual([['jump', 1], ['mine', 0]])
})

it('exactly those keys go before what a sign on another keyboard shares with them', () => {
  const {pressed} = setUp([shortcut('numbers', 'Mod+Shift+7', about('writing'))], {main: [shortcut('list', 'Mod+/')]})
  const german = {key: '/', code: 'Digit7', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true}
  expect([pressed(german, WRITING), pressed(german)]).toEqual(['numbers', 'list'])
})

it('a room can’t take what people use the browser and any text with, and still changes how a message is copied', () => {
  const keys = ['Mod+v', 'Mod+c', 'Mod+z', 'Mod+Shift+z', 'Mod+a', 'Mod+r', 'Mod+l', 'Mod+w', 'Mod+t', 'Mod+[', 'F5', 'Alt+ArrowLeft', 'Mod+u']
  const {all} = setUp([shortcut('bold', 'Mod+b')], {room: [shortcut('greedy', keys), shortcut('copy', keys, about('message'))], roomKeys: [{id: 'bold', keys}]})
  const left = Object.fromEntries(all.map(({action: {id}, combinations}) => [id, combinations.map(({key}) => key).join('')]))
  expect(left).toEqual({greedy: 'u', copy: 'cu', bold: 'u'})
  expect(setUp([shortcut('paste', 'Mod+v')], {keys: [{id: 'paste', keys: 'Mod+r'}]}).all[0].combinations, 'the person can').toHaveLength(1)
})

it('a room can’t take the way out on a keyboard where that sign needs Shift', () => {
  const main = [shortcut('list', 'Mod+/'), shortcut('close', 'Mod+.', {applies: () => true})]
  const sign = (key: string, code: string) => ({key, code, metaKey: true, ctrlKey: false, altKey: false, shiftKey: true})
  const [german, french] = [sign('/', 'Digit7'), sign('.', 'Comma')]
  const keys = ['Mod+Shift+/', 'Mod+Shift+.', 'Mod+Shift+7']
  for (const {pressed} of [setUp([], {main, room: [shortcut('trap', keys)]}), setUp([shortcut('bold', 'Mod+b')], {main, roomKeys: [{id: 'bold', keys}]})]) {
    expect([pressed(german), pressed(french)]).toEqual(['list', 'close'])
  }
})

it('what’s about a conversation needs one that the person is in', () => {
  const {pressed} = setUp([shortcut('files', 'Mod+o', about('openRoom'))])
  expect([place(), place({roomId: null}), place({wholeChat: {room: () => ({invited: true})}}), place({wholeChat: {room: () => null}})].map(at => pressed('Mod+o', at))).toEqual(['files', null, null, null])
})

it('says which keys can’t be any, and goes on with the rest', () => {
  const {all} = setUp([shortcut('odd', ['Cmd+K', 'Mod+k', 'Ctrl+k', 'Mod+k', 'Hm+K'])])
  expect(all[0].combinations).toHaveLength(2)
  expect(vi.mocked(console.warn).mock.calls).toEqual([['“Cmd+K” can’t be the keys of “odd”'], ['“Hm+K” can’t be the keys of “odd”']])
})

describe('an action of achat’s that a room changed', () => {
  let applies = true
  const original = shortcut('read', ['Escape', 'ArrowUp', 'Mod+j'], {applies: () => applies})
  const changed = (keys: Own['keys'], more: {about?: About; applies?: () => boolean} = {}) => shortcut('read', keys, more)
  beforeEach(() => { applies = true })

  it('leaves those keys to achat’s that a room can’t take, if it still asks for them', () => {
    const {pressed, all} = setUp([], {before: [original], room: [changed(['Escape', 'ArrowDown', 'Mod+j', 'Mod+u'])]})
    expect(all.map(({ofRoom, combinations}) => [ofRoom, combinations.length]), 'each once').toEqual([[true, 2], [false, 1]])
    expect(['Escape', 'ArrowUp', 'ArrowDown', 'Mod+j', 'Mod+u'].map(keys => pressed(keys))).toEqual(['read', null, null, 'read of the room', 'read of the room'])
    expect(setUp([], {before: [original]}).pressed('Escape'), 'none for one that it took away').toBeNull()
  })

  it('has those only where they were for it before, and still are, and the room’s own keys anywhere', () => {
    const {pressed} = setUp([], {before: [original], room: [changed(['ArrowUp', 'Mod+u'])]})
    applies = false
    expect([pressed('ArrowUp'), pressed('Mod+u')], 'or it could take the arrows from who is writing').toEqual([null, 'read of the room'])
    applies = true
    expect(setUp([], {before: [original], room: [changed('ArrowUp', {applies: () => false})]}).pressed('ArrowUp')).toBeNull()
  })

  it('doesn’t get in front of what had the key before', () => {
    const [mine, chosen] = [shortcut('mine', 'Escape'), shortcut('chosen', 'Mod+m')]
    const room = [changed('Escape')]
    expect(setUp([mine], {before: [original, mine], room}).pressed('Escape')).toBe('mine')
    expect(setUp([mine], {before: [mine, original], room}).pressed('Escape')).toBe('read')
    expect(setUp([chosen], {before: [chosen, original], keys: [{id: 'chosen', keys: 'Escape'}], room}).pressed('Escape')).toBe('chosen')
    expect(setUp([mine], {before: [original], room}).pressed('Escape'), 'one that’s only for this room').toBe('mine')
  })

  it('has the keys that the person chose for it, and another action with that id has none of them', () => {
    const keys = [{id: 'read', keys: 'Shift+Escape'}]
    const {all} = setUp([], {before: [original], keys, room: [changed('Escape')]})
    expect(all.map(({ofRoom, combinations}) => [ofRoom, combinations.map(({key, shift}) => `${shift ? 'Shift+' : ''}${key}`)])).toEqual([[true, []], [false, ['Shift+Escape']]])
    expect(setUp([], {before: [original], room: [changed('Escape', about('writing'))]}).pressed('Escape', WRITING)).toBeNull()
  })

  it('is there only once for whoever looks for it by its words', () => {
    const {all} = setUp([], {before: [original], room: [changed('Escape')]})
    expect(all.filter(({action}) => !action.notIn?.includes('jump')).map(({ofRoom}) => ofRoom)).toEqual([true])
  })
})
