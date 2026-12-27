import {expect, it, vi} from 'vitest'
import type {Message, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {menuOf, runAction} from './actions'
import type {MessageAction, Place, RoomAction} from './extensionPoints'
import {inOrder} from './inOrder'

const at: Place<'message'> = {message: {id: '1'} as Message, chat: standIn(), compose: () => {}, open: () => {}, show: () => {}, write: () => {}}
const action = (id: string, more: Partial<MessageAction> = {}): MessageAction => ({id, about: 'message', label: id, run: () => {}, ...more})
const orderOf = (...actions: MessageAction[]) => inOrder(actions).map(({id}) => id).join(' ')

it('keeps the order they came in, unless one says where it goes', () => {
  expect(orderOf(action('a'), action('b'), action('c'))).toBe('a b c')
  expect(orderOf(action('a'), action('b'), action('c', {after: 'a'}))).toBe('a c b')
  expect(orderOf(action('a'), action('b'), action('c', {before: 'a'}))).toBe('c a b')
})

it('puts the one that came last nearest to what several go by, each with what follows it', () => {
  expect(orderOf(action('a'), action('z'), action('b', {after: 'a'}), action('c', {after: 'a'}), action('d', {after: 'b'}))).toBe('a c b d z')
  expect(orderOf(action('z'), action('a'), action('b', {before: 'a'}), action('c', {before: 'a'}))).toBe('z b c a')
})

it('leaves one where it came if what it goes by isn’t there, and loses none that go by each other', () => {
  expect(orderOf(action('a'), action('b', {after: 'gone'}), action('c'))).toBe('a b c')
  expect(orderOf(action('a'), action('b', {before: 'gone', after: 'c'}), action('c'))).toBe('a c b')
  expect(orderOf(action('a', {after: 'b'}), action('b', {after: 'a'}), action('self', {after: 'self'}), action('c')).split(' ').sort()).toEqual(['a', 'b', 'c', 'self'])
})

it('puts in a menu what applies, in order, without one that can’t judge, and with its words for what it’s about', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const broken = () => { throw new Error('unexpected content') }
  const menu = menuOf([action('a'), action('b', {applies: () => false}), action('c', {applies: broken}), action('d', {before: 'a'})], at, () => at)
  expect(menu.map(({id}) => id)).toEqual(['d', 'a'])
  const mute: RoomAction = {id: 'mute', about: 'room', label: ({room}) => `Mute ${room.name}`, run: () => {}}
  const lake = {room: {name: 'Lake'} as RoomSummary, chat: at.chat}
  expect(menuOf([mute], lake, () => lake).map(({label}) => label)).toEqual(['Mute Lake'])
})

it('runs one only while it still applies, however it was reached', async () => {
  const run = vi.fn()
  let isThere = true
  const one = action('a', {applies: () => isThere, run})
  await runAction(one, at)
  expect(run.mock.calls).toEqual([[at]])
  isThere = false
  await expect(runAction(one, at)).rejects.toThrow('isn’t possible any more')
  expect(run).toHaveBeenCalledTimes(1)
})

it('runs one from a menu only while it still applies, too', async () => {
  const run = vi.fn()
  let isThere = true
  const [entry] = menuOf([action('a', {applies: () => isThere, run})], at, () => at)
  isThere = false
  await expect(entry.run(() => {})).rejects.toThrow('isn’t possible any more')
  expect(run).not.toHaveBeenCalled()
})

it('leaves out of a menu what says so', () => {
  expect(menuOf([action('a', {notIn: ['menu']}), action('b', {notIn: ['shortcuts']})], at, () => at).map(({id}) => id)).toEqual(['b'])
})
