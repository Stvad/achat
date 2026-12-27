import {expect, it} from 'vitest'
import {composersOf} from '@/app/context'
import type {ChatApi, Message} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {addHere} from './addHere'
import {stagingOf} from './staging'

const setUp = () => {
  const chat = {attachments: {refusal: async () => null, location: {look: async () => 'none' as const}}, drafts: createDevice().reopen()} as unknown as ChatApi
  return {composers: composersOf(chat), staged: () => stagingOf(chat).of('!a'), add: () => addHere(chat, '!a', [new File(['x'], 'one')])}
}
const mode = {id: 'x', label: 'x', message: {id: '1'} as Message}
const bob = {userId: '@bob:x', text: '@Bob'}

it.each([['a new message', null], ['an answer', mode]])('takes the words of %s along', (_, answering) => {
  const {composers, staged, add} = setUp()
  if (answering) composers.start('!a', answering)
  composers.setText('!a', '@Bob look')
  composers.mention('!a', bob)
  add()
  expect(staged()).toMatchObject({caption: '@Bob look', mentions: [bob]})
  expect(composers.read('!a')).toMatchObject({text: '', mentions: [], mode: answering})
  add()
  expect(staged().caption).toBe('@Bob look')
})

it('leaves a change to a message alone', () => {
  const {composers, staged, add} = setUp()
  composers.setText('!a', 'my draft')
  composers.start('!a', {...mode, text: 'old words'})
  add()
  expect(staged().caption).toBe('')
  expect(composers.read('!a').text).toBe('old words')
})
