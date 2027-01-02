import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createDevice} from '@/chat/drafts.testing'
import type {Mention, Message} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {createComposers, type ComposerMode, type Composers} from './composers'

// What someone wrote for a message goes out for that message, once, or can still be sent for it. That holds
// for answers and for changes, however many are on their way, and also when achat closes in between. Only the
// person decides otherwise: by cancelling, by emptying the box, or by answering another message instead.
// Who goes back to an answer or a change finds there what they had written for it.
// “Reply” in a notification (`tap`) is for a message that may come only later (`comes`).

const step = fc.record({
  act: fc.constantFrom('type', 'type', 'type', 'reply', 'reply', 'edit', 'tap', 'tap', 'comes', 'cancel', 'empty', 'send', 'send', 'send', 'fails', 'fails', 'arrives', 'closes'),
  pick: fc.nat(5),
})
const words = (text: string) => text.split(/\s+/).filter(Boolean)
const isTyped = (word: string) => word.startsWith('word')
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
  /** Typed while the box waited for a message, and for which, until the person decides something else. */
  const awaiting = new Map<string, string>()
  const inBox = () => words(read().text)
  const check = (text: string, mentions: readonly Mention[], mode: ComposerMode | null) => {
    // Words that are for no message may go along with an answer.
    const fits = (its: string | undefined) => its === target(mode) || (its === PLAIN && mode?.id === 'reply')
    expect(words(text).filter(word => !fits(meant.get(word))), `in a text for ${target(mode)}`).toEqual([])
    expect(mentions.map(mention => mention.text), 'each word stands for somebody').toEqual(expect.arrayContaining(words(text).filter(isTyped)))
  }
  const send = () => {
    if (!read().text.trim()) return
    let settle: (arrives: boolean) => void = () => {}
    const answer = new Promise<void>((resolve, reject) => { settle = arrives => (arrives ? resolve() : reject(new Error('it failed'))) })
    const act = vi.fn<Parameters<Composers['send']>[1]>(() => answer)
    const done = composers.send('a', act).catch(() => {})
    // Not in `act`: what fails there counts as a text that didn't go out, and nobody hears of it.
    const [{body, mentions = []}, mode] = act.mock.lastCall!
    check(body, mentions, mode)
    pending.push({text: body, settle, done})
  }
  const settle = async (pick: number, arrives: boolean) => {
    const [sent] = pending.splice(pick % (pending.length || 1), 1)
    if (!sent) return
    if (arrives) arrived.push(...words(sent.text))
    sent.settle(arrives)
    await sent.done
  }
  /** What's neither out nor on its way. */
  const writtenFor = (mode: ComposerMode) => {
    const gone = [...arrived, ...pending.flatMap(({text}) => words(text))]
    return [...meant].filter(([word, its]) => isTyped(word) && its === target(mode) && !gone.includes(word)).map(([word]) => word)
  }
  for (const [i, {act, pick}] of steps.entries()) {
    const {text, mode} = read()
    const changing = mode?.id === 'edit'
    const message = {eventId: `$${pick % 3}`, roomId: 'a', senderId: '@b:x'} as Message
    if (act === 'type') {
      meant.set(`word${i}`, target(mode))
      if (read().answers !== null) awaiting.set(`word${i}`, read().answers!)
      composers.setText('a', `${text} word${i}`)
      composers.mention('a', {userId: `@${i}:x`, text: `word${i}`})
    } else if (act === 'reply' || act === 'comes') {
      const eventId = act === 'reply' ? message.eventId : read().answers
      if (eventId === null) continue
      const reply = {id: 'reply', message: {...message, eventId}, label: 'reply'}
      if (!changing) inBox().forEach(word => meant.set(word, target(reply)))
      const before = inBox()
      composers.start('a', reply)
      expect(read().answers).toBe(null)
      if (act === 'comes') expect(inBox(), 'what was typed until it came').toEqual(expect.arrayContaining(before))
      expect(inBox(), `written for ${target(reply)} before`).toEqual(expect.arrayContaining(writtenFor(reply)))
    } else if (act === 'tap') {
      const before = inBox()
      if (!changing) before.forEach(word => meant.set(word, PLAIN))
      composers.answer('a', message.eventId!)
      expect([read().mode, read().answers], 'nothing typed now is for another message').toEqual([null, message.eventId])
      if (!changing) expect(inBox(), 'what was begun').toEqual(expect.arrayContaining(before))
    } else if (act === 'edit') {
      const edit = {id: act, message, label: act, text: `old${i}`}
      meant.set(`old${i}`, target(edit))
      const written = writtenFor(edit)
      composers.start('a', edit)
      // Maybe one that failed first, and only then what was written since.
      if (written.length) expect(inBox(), `written for ${target(edit)} before`).not.toContain(`old${i}`)
    } else if (act === 'cancel') {
      inBox().forEach(word => (changing ? meant.delete(word) : meant.set(word, PLAIN)))
      composers.finish('a')
    } else if (act === 'empty') {
      inBox().forEach(word => meant.delete(word))
      composers.setText('a', '')
    } else if (act === 'send') send()
    else if (act === 'closes') {
      // Nothing says of those on their way that they waited for a message. They come back like any that are for no message.
      pending.forEach(({text}) => words(text).forEach(word => awaiting.delete(word)))
      pending = []
      composers = createComposers(device.reopen())
      expect(read().answers, 'nobody waits for it any more').toBe(null)
    } else await settle(pick, act === 'arrives')
    check(read().text, read().mentions, read().mode)
    if (read().answers !== null) expect(read().mode, 'it’s for no message until then').toBe(null)
    if (['reply', 'edit', 'tap', 'cancel', 'empty'].includes(act)) awaiting.clear()
    // Sent as an ordinary message and back in the box as one, they join an answer like any other words that are for no message.
    if (!read().mode && read().answers === null) inBox().forEach(word => awaiting.delete(word))
    if (read().mode) expect(inBox().filter(word => awaiting.has(word) && awaiting.get(word) !== read().mode!.message.eventId), 'for another message').toEqual([])
  }
  while (pending.length) await settle(0, false)
  // Whatever waits comes to the box by itself, once what's there is sent.
  for (let left = 200; read().text.trim() || read().mode || read().answers; left--) {
    expect(left, 'it ends').toBeGreaterThan(0)
    check(read().text, read().mentions, read().mode)
    if (!read().text.trim()) composers.finish('a')
    send()
    await settle(0, true)
  }
  expect(arrived.filter(isTyped).toSorted()).toEqual([...meant.keys()].filter(isTyped).toSorted())
}))
