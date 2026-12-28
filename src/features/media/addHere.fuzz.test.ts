import fc from 'fast-check'
import {expect} from 'vitest'
import {composersOf} from '@/app/context'
import type {Mention, Message, OutgoingAttachment} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import type {Drafts} from '@/chat/drafts'
import {createDevice} from '@/chat/drafts.testing'
import {createAnswers, fuzz} from '@/fuzz.testing'
import {addHere, takeBack} from './addHere'
import {stagingOf} from './staging'

// Words move between the text box and the caption of files, in any order, while others go out. None is
// lost, whatever fails and whenever achat closes, and whom they mention stays with them.

const message = {eventId: '$1', roomId: 'a', senderId: '@b:x'} as Message
const act = fc.constantFrom('type', 'type', 'caption', 'add', 'add', 'take out', 'give up', 'send', 'send', 'answer', 'works', 'works', 'fails', 'edit', 'end edit', 'closes')
const settle = () => new Promise(resolve => setImmediate(resolve))
const words = (text: string) => text.split(/\s+/).filter(Boolean)

fuzz('never loses a word on its way to a caption and back', 200, fc.asyncProperty(fc.array(fc.record({act, pick: fc.nat(5), wait: fc.boolean()}), {maxLength: 25}), async steps => {
  const device = createDevice()
  const typed: string[] = []
  const safe = new Set<string>()
  const see = (text: string, mentions: readonly Mention[] = []) => words(text).forEach(word => {
    safe.add(word)
    if (word.startsWith('@')) expect(mentions).toContainEqual({userId: `${word}:x`, text: word})
  })
  const open = () => {
    const answers = createAnswers()
    const {save, files, ...rest} = device.reopen()
    /** A page that was closed can't write any more, whatever it was waiting for. */
    let isOpen = true
    const drafts: Drafts = {...rest, save: (...given) => { if (isOpen) save(...given) }, files: {
      ...files, keep: async (...given) => isOpen && files.keep(...given), drop: async (...given) => { if (isOpen) await files.drop(...given) },
    }}
    const send = (_: string, {caption, mentions}: OutgoingAttachment) => answers.later(() => see(caption ?? '', mentions))
    const chat = standIn({attachments: {refusal: async () => null, location: {look: async () => 'none' as const, isKept: async () => false}, send}, drafts})
    return {chat, answers, composers: composersOf(chat), staging: stagingOf(chat), close: () => { isOpen = false }}
  }
  let app = open()
  await settle()
  for (const [i, {act, pick, wait}] of steps.entries()) {
    const {chat, answers, composers, staging} = app
    const {items, caption, sending} = staging.of('a')
    if (act === 'type' && !items.length) { // the files cover the text box
      const word = pick > 2 ? `@bob${i}` : `word${i}`
      typed.push(word)
      composers.setText('a', `${composers.read('a').text} ${word}`)
      if (pick > 2) composers.mention('a', {userId: `${word}:x`, text: word})
    } else if (act === 'caption' && items.length && !sending) {
      const word = pick > 2 ? `@bob${i}` : `word${i}`
      typed.push(word)
      staging.setCaption('a', `${caption} ${word}`)
      if (pick > 2) staging.mention('a', {userId: `${word}:x`, text: word})
    } else if (act === 'add') addHere(chat, 'a', Array.from({length: 1 + pick % 3}, (_, n) => new File(['x'], `${i}-${n}`)))
    else if (act === 'take out' && items.length && !sending) staging.remove('a', items[pick % items.length].id)
    else if (act === 'give up' && !sending) staging.clear('a')
    else if (act === 'send' && items.length) void staging.send('a')
    else if (act === 'answer' && items.length) void staging.send('a', message)
    else if (act === 'works' || act === 'fails') answers.answer(pick, act === 'works')
    else if (act === 'edit' && composers.read('a').mode === null) composers.start('a', {id: 'edit', label: 'Edit', message, text: ''})
    else if (act === 'end edit' && composers.read('a').mode) {
      see(composers.read('a').text, composers.read('a').mentions) // given up with the change
      composers.finish('a')
    } else if (act === 'closes') {
      app.close()
      app = open() // what was there before may only be found later
    }
    if (wait) await settle()
    takeBack(app.chat, 'a')
  }
  await settle()
  const {composers, staging} = app
  see(staging.of('a').caption, staging.of('a').mentions)
  see(composers.read('a').text, composers.read('a').mentions)
  composers.finish('a')
  see(composers.read('a').text, composers.read('a').mentions)
  expect(typed.filter(word => !safe.has(word))).toEqual([])
}))
