import {expect, it} from 'vitest'
import type {Message} from './api'
import {inWords, linksShownIn} from './words'

const say = (of: Partial<Message>) => inWords({kind: 'm.text', body: '', caption: null, attachment: null, content: {}, ...of} as Message)

it.each<[string, Partial<Message>, string]>([
  ['its text', {body: 'see you at eight'}, 'see you at eight'],
  ['a photo by what it is, not by its file’s name', {kind: 'm.image', body: 'IMG_1.jpg'}, 'Photo'],
  ['what was written with a photo, too', {kind: 'm.image', body: 'IMG_1.jpg', caption: 'the lake'}, 'Photo: the lake'],
  ['what was written with a photo, but not what hides in it', {kind: 'm.image', body: 'IMG_1.jpg', caption: 'by the thief', content: {html: 'by <span data-mx-spoiler>the thief</span>'}}, 'Photo: by …'],
  ['a voice message', {kind: 'm.audio', body: 'voice.ogg', attachment: {voice: true} as Message['attachment']}, 'Voice message'],
  ['a document by its name, which a person gave it', {kind: 'm.file', body: 'plan.pdf'}, 'plan.pdf'],
  ['what was written with a document first, and then its name', {kind: 'm.file', body: 'plan.pdf', caption: 'for\nSunday'}, 'for Sunday (plan.pdf)'],
  ['what was written with a document, but not what hides in it', {kind: 'm.file', body: 'plan.pdf', caption: 'by the thief', content: {html: 'by <span data-mx-spoiler>the thief</span>'}}, 'by … (plan.pdf)'],
  ['a document’s name, if all that was written with it hides', {kind: 'm.file', body: 'plan.pdf', caption: 'the thief', content: {html: '<span data-mx-spoiler>the thief</span>'}}, 'plan.pdf'],
  ['no name of a document that its sender hid', {kind: 'm.file', body: 'the thief.pdf', attachment: {spoiler: ''} as Message['attachment']}, 'File'],
  ['what was written with a hidden document, still without its name', {kind: 'm.file', body: 'the thief.pdf', caption: 'the end', attachment: {spoiler: 'it says who'} as Message['attachment']}, 'File: the end'],
  ['a document’s name on one line, without gaps', {kind: 'm.file', body: ' my\r\nplan\u2028for\u0000\u3164\u3164 us.pdf\t'}, 'my plan for us.pdf'],
  ['a document’s name in the direction it’s read in', {kind: 'm.file', body: 'plan\u202Efdp.exe\u2066'}, 'planfdp.exe'],
  ['a document’s name where the words before it can’t turn it around', {kind: 'm.file', body: 'plan.pdf', caption: 'look\u202E'}, 'look (plan.pdf)'],
  ['nothing of what was written with a document if it can’t be seen', {kind: 'm.file', body: 'plan.pdf', caption: '\u202E'}, 'plan.pdf'],
  ['a document whose name can’t be seen by what it is', {kind: 'm.file', body: '\u202E\u200B\u3164 \n'}, 'File'],
  ['a sound by what it is, whatever its file is called', {kind: 'm.audio', body: 'song.mp3'}, 'Audio'],
  ['one that was deleted', {kind: 'deleted'}, 'A message that was deleted'],
  ['several files by what was written with them', {kind: 'gallery', body: 'our trip', content: {html: '<span data-plain-body>our trip</span>'}}, 'our trip'],
  ['several files without that', {kind: 'gallery'}, 'Several files'],
  ['formatted text as it shows, not what its sender put beside it', {body: 'see you at **eight**', content: {html: 'send the <b>money</b>'}}, 'send the money'],
  ['words of two lines apart', {body: '', content: {html: '<p>milk</p><p>eggs<br>bread</p>'}}, 'milk eggs bread'],
  ['nothing hidden by HTML in capitals', {body: 'the thief', content: {html: '<SPAN DATA-MX-SPOILER>the thief</SPAN>'}}, 'Hidden words'],
  ['the name of a picture in the text, as an emoji of one’s own', {body: ':wave:', content: {html: '<img data-mx-emoticon alt=":wave:">'}}, ':wave:'],
  ['what a photo is, if all that was written with it hides', {kind: 'm.image', body: 'IMG_1.jpg', caption: 'the thief', content: {html: '<span data-mx-spoiler>the thief</span>'}}, 'Photo'],
  ['nothing that hides behind a spoiler', {body: 'she is the thief', content: {html: 'she is <span data-mx-spoiler>the thief</span>'}}, 'she is …'],
  ['that there’s only a spoiler', {body: 'the thief', content: {html: '<span data-mx-spoiler>the thief</span>'}}, 'Hidden words'],
])('says %s', (_, of, words) => {
  expect(say(of)).toBe(words)
})

it.each([
  ['as they were written', 'see <a href="https://example.com">there</a> and <a href="HTTPS://Example.org/a b">here</a>', ['https://example.com/', 'https://example.org/a%20b']],
  ['but none behind a spoiler', '<a href="https://example.com/a">a</a> <span data-mx-spoiler="the end">so <b><a href="https://example.com/b">b</a></b></span>', ['https://example.com/a']],
  ['nor in what isn’t shown', '<mx-reply><a href="https://example.com/a">a</a></mx-reply><template><a href="https://example.com/b">b</a></template>no', []],
  ['nor what’s no address', '<a href="there">a</a> <a href="https://">b</a> <a>c</a>', []],
  ['and none of a deleted message', undefined, []],
])('knows the links that a message shows, %s', (_, html, links) => {
  expect([...linksShownIn({content: {html}} as unknown as Message)]).toEqual(links)
})
