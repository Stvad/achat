import {beforeEach, expect, it, vi} from 'vitest'
import type {ExtensionCode, Identity} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {readTaken} from './taking'

const made = (n: number, over: Partial<ExtensionCode> = {}): ExtensionCode => ({
  source: `/** @name v${n} */`, name: `v${n}`, hash: `code ${n}`, version: `hash ${n}`, after: n > 1 ? `hash ${n - 1}` : null, afterId: n > 1 ? `$${n - 1}` : null,
  size: 1, isAsWritten: true, writtenBy: 'June', writer: {id: '@june:x', mine: false}, encrypted: true, addedBy: null, mayStillChange: true, trustIssue: null, ...over,
})
let messages: Record<string, ExtensionCode>
let trust: Identity['trust']
beforeEach(() => {
  messages = Object.fromEntries([1, 2, 3, 4].map(n => [`$${n}`, made(n)]))
  trust = 'verified'
})
const found = (eventId: string) => {
  if (!messages[eventId]) throw new Error('not there')
  return messages[eventId]
}
const chat = standIn({
  roomExtensions: {load: async (_: string, {eventId}: {eventId: string}) => found(eventId), look: async (_: string, {eventId}: {eventId: string}) => found(eventId)},
  identities: {look: async () => ({trust, unconfirmed: []})},
})
const take = (n: number, had = 1, people = ['@june:x']) => readTaken(chat, '!a:x', {id: 'x', eventId: `$${n}`, addedBy: '@june:x'}, {people, version: `hash ${had}`})

it('takes the next version by somebody the person was told about, also over some that this device missed', async () => {
  expect((await take(2))?.version).toBe('hash 2')
  expect((await take(4))?.version).toBe('hash 4')
  messages.$3 = made(3, {writer: {id: '@robin:x', mine: false}})
  expect((await take(4))?.version, 'June went on from what Robin made').toBe('hash 4')
})

it.each<[string, () => void]>([
  ['somebody else', () => { messages.$2 = made(2, {writer: {id: '@robin:x', mine: false}}) }],
  ['somebody who isn’t verified by now', () => { trust = 'unverified' }],
  ['somebody whose identity changed', () => { trust = 'changed' }],
  ['a message that isn’t encrypted', () => { messages.$2 = made(2, {encrypted: false}) }],
  ['a message with a note', () => { messages.$2 = made(2, {trustIssue: {text: 'Unlocked later', level: 'sign'}}) }],
  ['June, but put there by somebody else', () => { messages.$2 = made(2, {addedBy: 'Robin'}) }],
  ['June, who may not change that any more', () => { messages.$2 = made(2, {mayStillChange: false}) }],
  ['June, in a message that says something else', () => { messages.$2 = made(2, {isAsWritten: false}) }],
  ['June, but without a name', () => { messages.$2 = made(2, {source: 'code'}) }],
  ['the person themselves, on a device that asked them', () => { messages.$2 = made(2, {writer: {id: '@june:x', mine: true}}) }],
])('asks if it’s from %s', async (_, given) => {
  given()
  expect(await take(2)).toBeNull()
})

it('asks if an older one comes back, whatever the server says about it', async () => {
  expect(await take(2, 3)).toBeNull()
  messages.$1 = messages.$4 // another one for the id that the older one names
  expect(await take(2, 3)).toBeNull()
  messages.$2 = made(2, {after: null, afterId: null})
  expect(await take(2)).toBeNull()
  messages.$3 = made(3, {afterId: null})
  expect(await take(3, 1), 'what’s in between can’t be found').toBeNull()
})

it('ends with a chain that never does', async () => {
  messages.$2 = made(2, {after: 'hash 2', afterId: '$2'})
  expect(await take(2)).toBeNull()
})

it('doesn’t know if something can’t be read', async () => {
  delete messages.$2
  await expect(take(3)).rejects.toThrow('not there')
})

it('fetches nothing from anybody else, and nothing large without asking', async () => {
  const load = vi.spyOn(chat.roomExtensions, 'load')
  messages.$2 = made(2, {size: 5_000_001})
  expect(await take(2)).toBeNull()
  messages.$2 = made(2, {writer: {id: '@robin:x', mine: false}})
  expect([await take(2), load.mock.calls]).toEqual([null, []])
  load.mockRestore()
})

it('goes by what came with the code, whatever the server said of it before', async () => {
  const look = vi.spyOn(chat.roomExtensions, 'look').mockResolvedValueOnce(made(2))
  messages.$2 = made(2, {writer: {id: '@robin:x', mine: false}})
  expect(await take(2)).toBeNull()
  look.mockRestore()
})
