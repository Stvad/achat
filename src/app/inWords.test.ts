import {expect, it} from 'vitest'
import type {Message} from '@/chat/api'
import {inWords} from './inWords'

const say = (of: Partial<Message>) => inWords({kind: 'm.text', body: '', caption: null, attachment: null, content: {}, ...of} as Message)

it.each<[string, Partial<Message>, string]>([
  ['its text', {body: 'see you at eight'}, 'see you at eight'],
  ['a photo by what it is, not by its file’s name', {kind: 'm.image', body: 'IMG_1.jpg'}, 'Photo'],
  ['what was written with a photo', {kind: 'm.image', body: 'IMG_1.jpg', caption: 'the lake'}, 'the lake'],
  ['a voice message', {kind: 'm.audio', body: 'voice.ogg', attachment: {voice: true} as Message['attachment']}, 'Voice message'],
  ['a file by its name', {kind: 'm.file', body: 'plan.pdf'}, 'plan.pdf'],
  ['one that was deleted', {kind: 'deleted'}, 'A message that was deleted'],
  ['a place without a name', {kind: 'm.location', body: 'geo:1,2'}, 'Location'],
  ['nothing that hides behind a spoiler', {body: 'she is the thief', content: {html: 'she is <span data-mx-spoiler>the thief</span>'}}, 'she is'],
  ['that there’s only a spoiler', {body: 'the thief', content: {html: '<span data-mx-spoiler>the thief</span>'}}, 'Hidden words'],
])('says %s', (_, of, words) => {
  expect(say(of)).toBe(words)
})
