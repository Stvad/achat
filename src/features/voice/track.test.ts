import {expect, it} from 'vitest'
import type {Message} from '@/chat/api'
import {nextVoice, trackId} from './track'

const message = (id: string, over: object = {}) => ({id, eventId: `$${id}`, roomId: '!r', senderId: '@bea', mine: false, status: 'sent', trustIssue: null, attachment: {voice: true}, ...over}) as unknown as Message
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

it('stops before a message with a warning, rather than playing it or skipping past it', () => {
  const issue = (level: string) => message('b', {trustIssue: {text: '', level}})
  expect(next([message('a'), issue('warning'), message('c')])).toBeNull()
  expect(next([message('a'), issue('note'), message('c')])).toBeNull()
  expect(next([message('a'), issue('sign'), message('c')])).toBe('b')
})

it('goes on past a warning that was already there on the one just played', () => {
  const flagged = (id: string, text: string, senderId = '@bea') => message(id, {senderId, trustIssue: {text, level: 'warning'}})
  expect(next([flagged('a', 'unverified'), flagged('b', 'unverified')])).toBe('b')
  expect(next([flagged('a', 'unverified'), flagged('b', 'not encrypted')])).toBeNull()
  expect(next([flagged('a', 'unverified'), flagged('b', 'unverified', '@cal')])).toBeNull()
})

it('tells messages in different rooms apart, though their ids count from zero in each', () => {
  expect(trackId(message('12', {eventId: null}))).not.toBe(trackId(message('12', {eventId: null, roomId: '!other'})))
})

it('finds its place again after the room was opened anew and the ids start over', () => {
  const [played, anew] = [message('12', {eventId: '$played'}), message('3', {eventId: '$played'})]
  expect(next([anew, message('4'), message('12')], played)).toBe('4')
})
