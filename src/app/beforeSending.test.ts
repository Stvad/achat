import {expect, it, vi} from 'vitest'
import {wordsToSend} from './beforeSending'

const at = {roomId: '!a:x', threadId: null, isAnswer: false}
const sent = (typed: string, ...all: ((typed: string) => string)[]) => wordsToSend(all.map((words, i) => ({id: `${i}`, words})), typed, at, words => words.includes('@room'))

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

it('tells everyone only if that was typed', () => {
  expect(sent('dinner?', words => `@room ${words}`)).toBe('dinner?')
  expect(sent('@room dinner?', words => `${words}!`)).toBe('@room dinner?!')
})
