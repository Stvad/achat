import fc from 'fast-check'
import {expect} from 'vitest'
import {createDevice} from '@/chat/drafts.testing'
import type {Message} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {createComposers} from './composers'

// Nothing someone wrote is lost: it's in the text box, waiting beside it, sent, or was given up by
// cancelling the change to a message that it belonged to. Also not when achat closes in between.

const message = {eventId: '$1', roomId: 'a', senderId: '@b:x'} as Message
const step = fc.record({act: fc.constantFrom('type', 'type', 'type', 'reply', 'edit', 'cancel', 'send', 'send', 'fails', 'arrives', 'closes'), pick: fc.nat(5)})

fuzz('never loses a word', 300, fc.asyncProperty(fc.array(step, {maxLength: 30}), async steps => {
  const device = createDevice()
  let composers = createComposers(device.reopen())
  const words = (text: string) => text.split(/\s+/).filter(Boolean)
  const accounted = new Set<string>()
  const typed: string[] = []
  let pending: {text: string; settle: (arrives: boolean) => void; done: Promise<unknown>}[] = []
  const read = () => composers.read('a')
  const giveUp = () => { if (read().mode?.text !== undefined) words(read().text).forEach(word => accounted.add(word)) }
  const settle = async (pick: number, arrives: boolean) => {
    const [sent] = pending.splice(pick % (pending.length || 1), 1)
    if (!sent) return
    if (arrives) words(sent.text).forEach(word => accounted.add(word))
    sent.settle(arrives)
    await sent.done
  }
  for (const [i, {act, pick}] of steps.entries()) {
    if (act === 'type') {
      typed.push(`word${i}`)
      composers.setText('a', `${read().text} word${i}`)
    } else if (act === 'reply' || act === 'edit') {
      composers.start('a', {id: act, message, label: act, ...(act === 'edit' && {text: `old${i}`})})
    } else if (act === 'cancel') {
      giveUp()
      composers.finish('a')
    } else if (act === 'send') {
      const {text} = read()
      if (!text.trim()) continue
      let settled: (arrives: boolean) => void = () => {}
      const answer = new Promise<void>((resolve, reject) => { settled = arrives => (arrives ? resolve() : reject(new Error('it failed'))) })
      pending.push({text, settle: settled, done: composers.send('a', () => answer).catch(() => {})})
      expect(read().mode).toBeNull()
    } else if (act === 'closes') {
      pending = []
      composers = createComposers(device.reopen())
    } else await settle(pick, act === 'arrives')
  }
  while (pending.length) await settle(0, false)
  // What's beside the text box comes back when the change to a message ends.
  words(read().text).forEach(word => accounted.add(word))
  composers.finish('a')
  words(read().text).forEach(word => accounted.add(word))
  expect(typed.filter(word => !accounted.has(word))).toEqual([])
}))
