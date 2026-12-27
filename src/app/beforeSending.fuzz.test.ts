import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {piecesOf} from './beforeSending'

// What's shown before sending is put together from pieces, with a mark on those that differ from what was typed.

const text = fc.string({unit: fc.constantFrom('a', 'b', ' ', '\n', '.', '👍', '\u00a0'), maxLength: 14})

fuzz('shows exactly what will be sent, and marks every difference', 1000, fc.property(text, text, (typed, words) => {
  const pieces = piecesOf(typed, words)
  expect(pieces.map(piece => piece.words).join('')).toBe(words)
  const marks = pieces.filter(({typedTo}) => typedTo !== null)
  expect(marks.length > 0).toBe(typed !== words)
  for (const {typedTo} of marks) expect(typedTo).toBeLessThanOrEqual(typed.length)
  // What isn't marked was typed, in this order.
  let from = 0
  for (const piece of pieces.filter(({typedTo}) => typedTo === null)) {
    const at = typed.indexOf(piece.words, from)
    expect(at, JSON.stringify(piece.words)).toBeGreaterThanOrEqual(0)
    from = at + piece.words.length
  }
}))
