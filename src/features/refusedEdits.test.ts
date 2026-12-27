import {expect, it} from 'vitest'
import {composersOf} from '@/app/context'
import type {ChatApi, Message, RefusedChange} from '@/chat/api'
import {refusedEditsFeature} from './refusedEdits'

const message = {id: '1', eventId: '$x', roomId: '!r:x', senderId: '@me:x', threadId: null} as unknown as Message
const start = () => {
  let refuse: (refused: RefusedChange) => void = () => {}
  const chat = {changes: {onRefused: (listener: typeof refuse) => { refuse = listener; return () => {} }}} as unknown as ChatApi
  refusedEditsFeature[0].value.start(chat)
  return {composers: composersOf(chat), refuse: (over: Partial<RefusedChange> = {}) => refuse({message, text: {body: 'at 8'}, ...over})}
}

it('puts the words back, to send again as the same change, and keeps what was being written', () => {
  const {composers, refuse} = start()
  composers.setText('!r:x', 'something new')
  refuse()
  expect(composers.read('!r:x')).toMatchObject({text: 'at 8', mode: {id: 'edit', message, label: 'The server refused this change'}})
  composers.finish('!r:x')
  expect(composers.read('!r:x')).toMatchObject({text: 'something new', mode: null})
})

it('keeps them when something else is begun, though the message says something else', () => {
  const {composers, refuse} = start()
  refuse()
  composers.start('!r:x', {id: 'edit', message, label: 'Editing your message', text: 'at 7'})
  composers.finish('!r:x')
  expect(composers.read('!r:x')).toMatchObject({text: 'at 8', mode: {label: 'The server refused this change'}})
})

it('does the same in a thread, and for the text of a file', () => {
  const {composers, refuse} = start()
  refuse({message: {...message, threadId: '$t', attachment: {}} as unknown as Message})
  expect(composers.read('!r:x').mode).toBeNull()
  expect(composers.in('$t').read('!r:x')).toMatchObject({text: 'at 8', mode: {id: 'edit-caption'}})
})

it('has nothing to put back when a file’s text was taken away', () => {
  const {composers, refuse} = start()
  refuse({text: {body: ''}})
  expect(composers.read('!r:x').mode).toBeNull()
})
