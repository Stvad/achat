import {beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {asSent, DEFAULTS, forgetQuickReactions, pickToned, place, quickReactions, togglesFor} from './quick'
import {saveSkinTone} from './skinTone'

beforeEach(() => localStorage.clear())

it('puts a new one where the one unused for longest was, and moves nothing else', () => {
  const first = place(DEFAULTS, ['🎉'])
  expect(first).toEqual(['👍', '❤️', '😂', '😮', '😢', '🎉'])
  const second = place(first, ['👏', '🎉'])
  expect(second).toEqual(['👍', '❤️', '😂', '😮', '👏', '🎉'])
  expect(place(second, ['🎉', '👏'])).toEqual(second)
  const full = ['😮', '😂', '❤️', '👍', '👏', '🎉']
  expect(place(second, ['🔥', ...full])).toEqual(['👍', '❤️', '😂', '😮', '👏', '🔥'])
})

it('counts an emoji once, whichever form another app saved', () => {
  expect(place(DEFAULTS, ['❤', '❤️'])).toEqual(DEFAULTS)
  expect(place(place(DEFAULTS, ['☀']), ['☀️', '☀'])).toContain('☀️')
  expect(place(DEFAULTS, ['🎉', '❤️'])).toEqual(['👍', '❤️', '😂', '😮', '😢', '🎉'])
  const without = place(DEFAULTS, ['1️⃣', '🇫🇷', '👍🏽', '👩‍🚀', '🔥', '🎉'])
  expect(place(without, ['❤'])).toContain('❤️')
})

it('counts an emoji once in all tones, and shows the one used last', () => {
  expect(place(DEFAULTS, ['👍🏽', '👍'])).toEqual(['👍🏽', ...DEFAULTS.slice(1)])
  expect(place(DEFAULTS, ['👍', '👍🏽'])).toEqual(DEFAULTS)
  expect(place(place(DEFAULTS, ['👏']), ['👏🏿', '👏'])).toContain('👏🏿')
})

it('takes back the very one that was picked, also beside another tone', () => {
  expect(togglesFor(['👏🏽', '👏'], '👏🏽')).toEqual(['👏🏽'])
  expect(togglesFor(['👏', '🎉'], '👏🏽')).toEqual(['👏🏽', '👏'])
  expect(togglesFor(['❤'], '❤️')).toEqual(['❤'])
  expect([asSent(['👏🏽', '👏'], '👏🏽'), asSent(['👏🏿', '🎉'], '👏🏽'), asSent(['🎉'], '👏🏽')]).toEqual(['👏🏽', '👏🏿', undefined])
})

it('puts the new tone before it takes yours in another one back, which stays if that fails', async () => {
  const message = {reactions: [{key: '👏', mine: true}, {key: '👏🏿', mine: false}, {key: '🎉', mine: true}]} as unknown as Message
  const toggle = vi.fn<ChatApi['reactions']['toggle']>(async () => {})
  const chat = standIn({reactions: {toggle}})
  const toggled = () => toggle.mock.calls.map(([, key]) => key)
  await pickToned(chat, message, '👏🏽')
  expect(toggled()).toEqual(['👏🏽', '👏'])
  toggle.mockClear()
  toggle.mockRejectedValueOnce(new Error('offline'))
  await expect(pickToned(chat, message, '👏🏽')).rejects.toThrow('offline')
  expect(toggled()).toEqual(['👏🏽'])
})

it('leaves out what isn’t one emoji', () => {
  expect(place(DEFAULTS, ['lol', '1', '', '漢', '\u200d', '\ufe0f', '1\ufe0f', '🏽', '🇫', 'mxc://x/y', '🎉🎉'])).toEqual(DEFAULTS)
  expect(place(DEFAULTS, ['🎉', '\ufe0f🎉'])).toContain('🎉')
})

it('remembers the places on this device until signing out', async () => {
  const places = ['👍', '❤️', '😂', '😮', '👏', '🎉']
  quickReactions(['🎉'])
  expect(quickReactions(['👏', '🎉'])).toEqual(places)
  expect(quickReactions(null)).toEqual(places)
  saveSkinTone(5)
  expect(quickReactions(null), 'in the tone that was chosen').toEqual(['👍🏿', '❤️', '😂', '😮', '👏🏿', '🎉'])
  saveSkinTone(0)
  expect(quickReactions(null)).toEqual(places)
  await forgetQuickReactions()
  expect(quickReactions(null)).toEqual(DEFAULTS)
})

it.each(['{broken', '{}', '["👍"]', '["👍","👍","👍","👍","👍","👍"]', '[1,2,3,4,5,6]',
  '["a","b","c","d","e","f"]', '["👍","👍","🎉","😂","😮","😢","🙏"]', '["❤","❤️","🎉","😂","😮","😢"]'])('starts over from %s', saved => {
  localStorage.setItem('achat.quick-reactions', saved)
  expect(quickReactions(null)).toEqual(DEFAULTS)
})
