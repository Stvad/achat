import {expect, it} from 'vitest'
import type {Message} from './api'
import {inWords} from './words'

const say = (of: Partial<Message>) => inWords({kind: 'm.text', body: '', caption: null, attachment: null, content: {}, ...of} as Message)

it.each<[string, Partial<Message>, string]>([
  ['its text', {body: 'see you at eight'}, 'see you at eight'],
  ['a photo by what it is, not by its file’s name', {kind: 'm.image', body: 'IMG_1.jpg'}, 'Photo'],
  ['what was written with a photo', {kind: 'm.image', body: 'IMG_1.jpg', caption: 'the lake'}, 'the lake'],
  ['a voice message', {kind: 'm.audio', body: 'voice.ogg', attachment: {voice: true} as Message['attachment']}, 'Voice message'],
  ['a file by its name', {kind: 'm.file', body: 'plan.pdf'}, 'plan.pdf'],
  ['one that was deleted', {kind: 'deleted'}, 'A message that was deleted'],
  ['several files by what was written with them', {kind: 'gallery', body: 'our trip'}, 'our trip'],
  ['several files without that', {kind: 'gallery'}, 'Several files'],
  ['formatted text as it shows, not what its sender put beside it', {body: 'see you at **eight**', content: {html: 'send the <b>money</b>'}}, 'send the money'],
  ['words of two lines apart', {body: '', content: {html: '<p>milk</p><p>eggs<br>bread</p>'}}, 'milk eggs bread'],
  ['nothing hidden by HTML in capitals', {body: 'the thief', content: {html: '<SPAN DATA-MX-SPOILER>the thief</SPAN>'}}, 'Hidden words'],
  ['the name of a picture in the text, as an emoji of one’s own', {body: ':wave:', content: {html: '<img data-mx-emoticon alt=":wave:">'}}, ':wave:'],
  ['a file by its name, if all that was written with it hides', {kind: 'm.file', body: 'plan.pdf', caption: 'the thief', content: {html: '<span data-mx-spoiler>the thief</span>'}}, 'plan.pdf'],
  ['what a photo is, if all that was written with it hides', {kind: 'm.image', body: 'IMG_1.jpg', caption: 'the thief', content: {html: '<span data-mx-spoiler>the thief</span>'}}, 'Photo'],
  ['nothing that hides behind a spoiler', {body: 'she is the thief', content: {html: 'she is <span data-mx-spoiler>the thief</span>'}}, 'she is …'],
  ['where in it something hides', {body: 'who: the butler!', content: {html: 'who: <span data-mx-spoiler>the butler</span>!'}}, 'who: …!'],
  ['that there’s only a spoiler', {body: 'the thief', content: {html: '<span data-mx-spoiler>the thief</span>'}}, 'Hidden words'],
])('says %s', (_, of, words) => {
  expect(say(of)).toBe(words)
})
