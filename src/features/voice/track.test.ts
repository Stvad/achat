import {expect, it} from 'vitest'
import type {Message} from '@/chat/api'
import {nextVoice} from './track'

const message = (id: string, over: object = {}) => ({id, mine: false, status: 'sent', attachment: {voice: true}, ...over}) as unknown as Message
const text = (id: string) => message(id, {attachment: null})
const next = (list: Message[], after = list[0]) => nextVoice(list, after)?.id ?? null

it('finds the next voice message, past other messages and my own', () => {
  expect(next([message('a'), text('t'), message('mine', {mine: true}), message('b'), message('c')])).toBe('b')
  expect(next([message('a'), text('t')])).toBeNull()
  expect(next([message('b')], message('gone'))).toBeNull()
})

it('doesn’t go on from my own, or from or to a sound file', () => {
  expect(next([message('a', {mine: true}), message('b')])).toBeNull()
  expect(next([message('song', {attachment: {voice: false}}), message('b')])).toBeNull()
  expect(next([message('a'), message('song', {attachment: {voice: false}})])).toBeNull()
})
