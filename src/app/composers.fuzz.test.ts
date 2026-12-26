import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createComposers, type ComposerMode} from './composers'

// Nothing someone wrote is lost: it's in the text box, waiting beside it, sent, or was given up by
// ending the change to a message that it belonged to.

const send = async () => {}
const step = fc.record({act: fc.constantFrom('type', 'type', 'type', 'reply', 'edit', 'cancel', 'send', 'send', 'fails', 'arrives', 'append'), pick: fc.nat(5)})

fuzz('never loses a word', 300, fc.property(fc.array(step, {maxLength: 30}), steps => {
  const composers = createComposers()
  const words = (text: string) => text.split(/\s+/).filter(Boolean)
  const accounted = new Set<string>()
  const typed: string[] = []
  const pending: {text: string; mode: ComposerMode | null}[] = []
  const read = () => composers.read('a')
  const isChange = () => read().mode?.text !== undefined
  /** What was added for the person, not written into a change, so no change may take it along. */
  const appended = new Set<string>()
  const giveUp = () => { if (isChange()) words(read().text).filter(word => !appended.has(word)).forEach(word => accounted.add(word)) }
  steps.forEach(({act, pick}, i) => {
    if (act === 'type') {
      typed.push(`word${i}`)
      composers.setText('a', `${read().text} word${i}`)
    } else if (act === 'append') {
      typed.push(`word${i}`)
      appended.add(`word${i}`)
      composers.append('a', `word${i}`)
    } else if (act === 'reply' || act === 'edit') {
      giveUp()
      composers.start('a', {label: act, send, ...(act === 'edit' && {text: `old${i}`})})
    } else if (act === 'cancel') {
      giveUp()
      composers.finish('a')
    } else if (act === 'send') {
      const {text, mode} = read()
      if (!text.trim()) return
      pending.push({text, mode})
      composers.finish('a', {sent: true})
      expect(read().mode).toBeNull()
    } else {
      const [sent] = pending.splice(pick % (pending.length || 1), 1)
      if (!sent) return
      if (act === 'arrives') words(sent.text).forEach(word => accounted.add(word))
      else composers.restore('a', {body: sent.text}, sent.mode)
    }
  })
  pending.forEach(({text, mode}) => composers.restore('a', {body: text}, mode))
  // What's beside the text box comes back when the change to a message ends.
  words(read().text).forEach(word => accounted.add(word))
  composers.finish('a')
  words(read().text).forEach(word => accounted.add(word))
  expect(typed.filter(word => !accounted.has(word))).toEqual([])
}))
