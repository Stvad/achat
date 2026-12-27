import {expect, it, vi} from 'vitest'
import type {Mention} from '@/chat/api'
import {cutAtHidden, piecesOf, wordsToSend} from './beforeSending'

const at = {roomId: '!a:x', threadId: null, isAnswer: false}
const [ANN, ZED]: Mention[] = [{userId: '@ann:x', text: '@Ann'}, {userId: '@zed:x', text: '@Zed...'}]
const sentWith = (mentions: readonly Mention[]) => (typed: string, ...all: ((typed: string) => string)[]) => wordsToSend(all.map((words, i) => ({id: `${i}`, words})), {...at, typed, mentions})
const sent = sentWith([])

it('changes what’s typed with one after the other', () => {
  expect(sent('a -> b', words => words.replace('->', '→'), words => `${words}!`)).toBe('a → b!')
  expect(sent('a')).toBe('a')
})

it('keeps the words from before one that fails or leaves nothing', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(sent('a', () => { throw new Error('no') }, words => `${words}!`, () => ' \n')).toBe('a!')
  expect(warn).toHaveBeenCalledOnce()
  warn.mockRestore()
})

it('tells exactly those of the message whom the typed words tell, and does without what would change that', () => {
  const dotted = (words: string) => words.replaceAll('...', '…')
  expect(sent('dinner?', words => `@room ${words}`, words => `${words}!`), 'and with the rest').toBe('dinner?!')
  expect(sent('@room dinner?', words => words.replace('@', ''))).toBe('@room dinner?')
  expect(sentWith([ZED])('hi @Zed...', dotted), 'who wouldn’t hear of it any more').toBe('hi @Zed...')
  expect(sentWith([ZED])('hi @Zed... so...', words => words.replace(/\.\.\.$/, '…'))).toBe('hi @Zed... so…')
  expect(sentWith([ANN])('hi', words => `${words} @Ann`), 'who was picked and then deleted').toBe('hi')
  expect(sentWith([ANN])('hi @Ann', words => `${words}@room`), 'which only counts beside a mention').toBe('hi @Ann')
})

const marked = (typed: string, words: string) => piecesOf(typed, words).map(({words: piece, typedTo}) => (typedTo === null ? piece : `[${piece}]${typedTo}`)).join('')
it('marks whole words where they differ, in each line, with where that was typed', () => {
  expect(marked('so -> there', 'so → there')).toBe('so [→]5 there')
  expect(marked('one\ntwo...\nthree\nfour...', 'one\ntwo…\nthree\nfour…')).toBe('one\n[two…]10\nthree\n[four…]24')
  expect(marked('a 👍🏽b', 'a 👍🏿b'), 'no half of a sign').toBe('a [👍🏿b]7')
  expect(marked('a b', 'a')).toBe('[a]3')
  expect(marked('a\nb', 'a\n')).toBe('a\n[]3')
  expect(marked('one\ntwo', 'one, two, three')).toBe('[one, two, three]7')
  expect(marked('same', 'same')).toBe('same')
})

it.each([
  ['a\u200bb', ['a', '\u200b', 'b']], ['\u202eab', ['', '\u202e', 'ab']], ['Oh\u00a0!', ['Oh', '\u00a0', '!']], ['\u3164\u2800', ['', '\u3164', '', '\u2800', '']], ['a\u200db', ['a', '\u200d', 'b']],
  ['👍\u200d', ['👍', '\u200d', '']], ['a\ufe0f', ['a', '\ufe0f', '']], ['a\u{e0041}', ['a', '\u{e0041}', '']], ['e\u034f', ['e', '\u034f', '']],
  ['e\u0301 नमस्ते สวัสดี\tb\n…', ['e\u0301 नमस्ते สวัสดี\tb\n…']], ['👩🏽\u200d🚀 ❤️\u200d🔥 ❤️ 1️⃣ 🇳🇱', ['👩🏽\u200d🚀 ❤️\u200d🔥 ❤️ 1️⃣ 🇳🇱']], ['', ['']],
])('finds what’s hidden in %j', (words, parts) => expect(cutAtHidden(words)).toEqual(parts))
