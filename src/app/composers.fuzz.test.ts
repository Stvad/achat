import fc from 'fast-check'
import {expect} from 'vitest'
import {createDevice} from '@/chat/drafts.testing'
import type {Message} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {createComposers, type ComposerMode} from './composers'

// What someone wrote for a message goes out for that message, once, or can still be sent for it. That holds
// for answers and for changes, however many are on their way, and also when achat closes in between. Only the
// person decides otherwise: by cancelling, by emptying the box, or by answering another message instead.

const step = fc.record({
  act: fc.constantFrom('type', 'type', 'type', 'reply', 'reply', 'edit', 'cancel', 'empty', 'send', 'send', 'send', 'fails', 'fails', 'arrives', 'closes'),
  pick: fc.nat(5),
})
const words = (text: string) => text.split(/\s+/).filter(Boolean)
const PLAIN = 'no message'
const target = (mode: ComposerMode | null) => (mode ? `${mode.id} ${mode.message.eventId}` : PLAIN)

fuzz('sends each word once, for the message it was written for', 300, fc.asyncProperty(fc.array(step, {maxLength: 40, size: 'max'}), async steps => {
  const device = createDevice()
  let composers = createComposers(device.reopen())
  /** What each word is for. Without those that were given up. */
  const meant = new Map<string, string>()
  const arrived: string[] = []
  let pending: {text: string; settle: (arrives: boolean) => void; done: Promise<unknown>}[] = []
  const read = () => composers.read('a')
  const inBox = () => words(read().text)
  const check = (text: string, mode: ComposerMode | null) => {
    // Words that are for no message may go along with an answer.
    const fits = (its: string | undefined) => its === target(mode) || (its === PLAIN && mode?.id === 'reply')
    expect(words(text).filter(word => !fits(meant.get(word))), `in a text for ${target(mode)}`).toEqual([])
  }
  const send = () => {
    const {text} = read()
    if (!text.trim()) return
    let settle: (arrives: boolean) => void = () => {}
    const answer = new Promise<void>((resolve, reject) => { settle = arrives => (arrives ? resolve() : reject(new Error('it failed'))) })
    const done = composers.send('a', ({body}, mode) => {
      check(body, mode)
      return answer
    }).catch(() => {})
    pending.push({text, settle, done})
  }
  const settle = async (pick: number, arrives: boolean) => {
    const [sent] = pending.splice(pick % (pending.length || 1), 1)
    if (!sent) return
    if (arrives) arrived.push(...words(sent.text))
    sent.settle(arrives)
    await sent.done
  }
  for (const [i, {act, pick}] of steps.entries()) {
    const {text, mode} = read()
    const changing = mode?.id === 'edit'
    const message = {eventId: `$${pick % 3}`, roomId: 'a', senderId: '@b:x'} as Message
    if (act === 'type') {
      meant.set(`word${i}`, target(mode))
      composers.setText('a', `${text} word${i}`)
    } else if (act === 'reply') {
      const reply = {id: act, message, label: act}
      if (!changing) inBox().forEach(word => meant.set(word, target(reply)))
      composers.start('a', reply)
    } else if (act === 'edit') {
      const edit = {id: act, message, label: act, text: `old${i}`}
      meant.set(`old${i}`, target(edit))
      composers.start('a', edit)
    } else if (act === 'cancel') {
      inBox().forEach(word => (changing ? meant.delete(word) : meant.set(word, PLAIN)))
      composers.finish('a')
    } else if (act === 'empty') {
      inBox().forEach(word => meant.delete(word))
      composers.setText('a', '')
    } else if (act === 'send') send()
    else if (act === 'closes') {
      pending = []
      composers = createComposers(device.reopen())
    } else await settle(pick, act === 'arrives')
    check(read().text, read().mode)
  }
  while (pending.length) await settle(0, false)
  // Whatever waits comes to the box by itself, once what's there is sent.
  while (read().text.trim() || read().mode) {
    check(read().text, read().mode)
    if (!read().text.trim()) composers.finish('a')
    send()
    await settle(0, true)
  }
  const typed = (word: string) => word.startsWith('word')
  expect(arrived.filter(typed).toSorted()).toEqual([...meant.keys()].filter(typed).toSorted())
}))
