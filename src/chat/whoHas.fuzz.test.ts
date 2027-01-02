import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {fromWords, toWords} from './whoHas'

const ids = fc.stringMatching(/^[\w-]{1,64}$/)
const eventIds = fc.stringMatching(/^\$[\w:./+-]{1,60}$/)

fuzz('reads back whatever it told', 200, fc.property(fc.array(fc.tuple(ids, eventIds), {maxLength: 20}), pairs => {
  const on = new Map(pairs)
  expect(fromWords(toWords(on))).toEqual(on)
}))

const anything = fc.oneof(fc.string({maxLength: 200}), fc.array(fc.oneof(ids, eventIds, fc.constantFrom('', ' ', '\n', '__proto__')), {maxLength: 12}).map(parts => parts.join(' ')))
fuzz('makes nothing but ids of what somebody else sent', 300, fc.property(anything, words => {
  for (const [id, eventId] of fromWords(words)!) {
    expect(id).toMatch(/^[\w-]{1,64}$/)
    expect(eventId).toMatch(/^\$\S+$/)
  }
}))
