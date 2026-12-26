import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {readShared} from './shared'

// Few words, so that fields often repeat or contain each other.
const words = fc.array(fc.constantFrom('lake', 'house', 'https://a.example/x', 'by the lake', ' ', '\n'), {maxLength: 4}).map(parts => parts.join(' '))

fuzz('keeps everything another app says, and says none of it twice', 300, fc.property(fc.record({title: words, text: words, url: words}), fields => {
  const form = new FormData()
  Object.entries(fields).forEach(([name, text]) => form.set(name, text))
  const text = readShared(form)?.text ?? ''
  const parts = Object.values(fields).map(part => part.trim()).filter(Boolean)
  parts.forEach(part => expect(text).toContain(part))
  // Whatever could be left out without losing a field should have been.
  const shortest = [...new Set(parts)].filter(part => !parts.some(other => other !== part && other.includes(part)))
  expect(text.length).toBe(shortest.join('\n').length)
}))
