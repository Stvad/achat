import fc from 'fast-check'
import {expect} from 'vitest'
import type {RoomAttachmentContentView} from '@/engine/generated/protocol'
import {fuzz} from '@/fuzz.testing'
import {withoutHiddenNames} from './search'

// Few letters, so that names are often the same, or part of another or of the words.
const written = fc.string({unit: fc.constantFrom('a', 'b', '\n', ' ', '$'), maxLength: 5})
const media = fc.record({kind: fc.constantFrom('image', 'video'), filename: written, spoiler: fc.constantFrom(null, '', 'why')}) as unknown as fc.Arbitrary<RoomAttachmentContentView & {kind: 'image' | 'video'}>
/** As the engine puts it together: each only once, and nothing that's empty. */
const bodyOf = (caption: string, names: readonly string[]) => [...new Set([caption, ...names])].filter(Boolean).join('\n')
const linesOf = (text: string) => text.split('\n')
const says = (line: string) => line.trim() !== ''

fuzz('says no name of a hidden photo, and leaves everything else as it is', 300, fc.property(written, fc.array(media, {maxLength: 4}), (caption, contents) => {
  const body = bodyOf(caption, contents.map(({filename}) => filename))
  const hidden = new Set(contents.filter(({spoiler}) => spoiler !== null).flatMap(({filename}) => linesOf(filename)).filter(says))
  const shown = linesOf(withoutHiddenNames(body, contents))
  expect(shown.filter(line => hidden.has(line))).toEqual([])
  const expected = linesOf(body).map(line => (hidden.has(line) ? expect.stringMatching(/^Hidden (photo|video)$/) as string : line))
  expect(shown).toEqual(expected)
}))
