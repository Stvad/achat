import {expect, it, vi} from 'vitest'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {nextVoice, renameOnceSent, trackId, trackOf} from './track'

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

/** A chat whose files can be somewhere else than a message says. */
const chatWith = (shown: Message, there: string) => {
  const listeners = new Set<() => void>()
  const now = {shown}
  const media = vi.fn(async ({content: {source}}: Message) => {
    if (source !== there) throw new Error('unavailable')
    return new Blob(['sound'])
  })
  const chat = standIn({media, messages: () => [now.shown], subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }})
  return {chat, media, listeners, show: (message: Message) => {
    now.shown = message
    listeners.forEach(listener => listener())
  }}
}
const sending = message('12', {eventId: null, content: {source: 'here'}})
const sent = message('12', {content: {source: 'server'}})

it('finds the sound of a message that was sent just when it was to play', async () => {
  const late = chatWith(sending, 'server')
  const loading = trackOf(late.chat, sending).load()
  await vi.waitFor(() => expect(late.listeners.size).toBe(1))
  late.show(sending) // something else changed
  late.show(sent)
  expect((await loading).size).toBe(5)
  expect(late.listeners.size).toBe(0)
  expect((await trackOf(chatWith(sent, 'server').chat, sending).load()).size).toBe(5)
})

it('gives a message its new name once it was sent, and then stops looking', () => {
  const [{chat, listeners, show}, rename] = [chatWith(sending, 'here'), vi.fn()]
  renameOnceSent(chat, sending, {rename})
  show(sending)
  expect(rename).not.toHaveBeenCalled()
  show(sent)
  show(sent)
  expect(rename.mock.calls).toEqual([['!r 12', '!r $12']])
  expect(listeners.size).toBe(0)
  // Thrown away before it was sent.
  const gone = chatWith(sending, 'here')
  renameOnceSent(gone.chat, sending, {rename})
  gone.show(message('13'))
  expect(gone.listeners.size).toBe(0)
  expect(rename).toHaveBeenCalledTimes(1)
})

it('says what’s wrong with a sound that isn’t there, at once if it was sent and soon if not', async () => {
  const {chat, media} = chatWith(sent, 'nowhere')
  await expect(trackOf(chat, sent).load()).rejects.toThrow('unavailable')
  expect(media).toHaveBeenCalledTimes(1)
  vi.useFakeTimers()
  const {chat: other, listeners} = chatWith(sending, 'nowhere')
  const failing = expect(trackOf(other, sending).load()).rejects.toThrow('unavailable')
  await vi.runAllTimersAsync()
  await failing
  expect(listeners.size).toBe(0)
  vi.useRealTimers()
})
