// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'
import {bringAlong} from './engine-types.mjs'
import {event, protocolOf} from './engine-types.testing.mjs'

const linesOf = text => text.split('\n').slice(0, -1)
/** What git makes of one change, with three lines around it. */
const patchOf = (before, after) => {
  const [old, now] = [linesOf(before), linesOf(after)]
  const start = old.findIndex((line, i) => line !== now[i])
  const same = old.toReversed().findIndex((line, i) => line !== now.at(-1 - i) || i >= Math.min(old.length, now.length) - start)
  const [from, to] = [Math.max(0, start - 3), old.length - same + 3]
  const those = (sign, lines) => lines.map(line => `${sign}${line}\n`).join('')
  return `--- a/x\n+++ b/x\n@@ -${from + 1} +${from + 1} @@\n${those(' ', old.slice(from, start))}${those('-', old.slice(start, old.length - same))}${those('+', now.slice(start, now.length - same))}${those(' ', old.slice(old.length - same, to))}`
}
/** As `git apply` does it: every line that isn't new has to be there. */
const apply = (text, patch) => {
  const side = sign => linesOf(patch.slice(patch.indexOf('\n@@ ') + 1)).slice(1).filter(line => !line.startsWith(sign)).map(line => `${line.slice(1)}\n`).join('')
  const parts = `\n${text}`.split(`\n${side('+')}`)
  return parts.length === 2 ? parts.join(`\n${side('-')}`).slice(1) : null
}
const bring = (before, ours, now) => {
  const patch = bringAlong(patchOf(before, ours), before, now)?.patch
  return patch ? apply(now, patch) : null
}

const FIELDS = ['a', 'b', 'c', 'd', 'e', 'f']
const fieldsOf = names => Object.fromEntries(names.map(name => [name, 'string']))
const fields = fc.subarray(FIELDS).map(fieldsOf)
const about = fc.boolean()
const make = (type, own, isDescribed) => event(type, own, isDescribed ? `/**  About ${type}. */` : null)
const events = fc.array(fc.tuple(fields, about), {minLength: 2, maxLength: 9}).map(all => all.map(([own, isDescribed], i) => make(`t${i}`, own, isDescribed)))
/** What Sable does to the event at a place. */
const edits = fc.array(fc.record({at: fc.nat(8), how: fc.constantFrom('add', 'add', 'remove', 'change'), own: fields, isDescribed: about}), {maxLength: 3})
const edited = (all, changes) => changes.reduce((now, {at, how, own, isDescribed}, i) => now.toSpliced(at % (now.length + 1), how === 'add' ? 0 : 1, ...(how === 'add' ? [make(`new${i}`, own, isDescribed)] : how === 'change' && now[at] ? [{...now[at], fields: own}] : [])), all)

/** As in Sable's, one event has no field, so each field is in a list, and one has a field that ours hasn't, so ours has a list. */
const ALWAYS = [make('none', {}, true), make('other', {z: 'string'}, true)]

fuzz('what comes out is what the generator would write with our event, or nothing', 1000, fc.property(events, fc.nat(9), fields, about, edits, (some, place, own, isDescribed, changes) => {
  const old = [...ALWAYS, ...some]
  const at = place % (old.length + 1)
  const ours = make('ours', own, isDescribed)
  const now = [...ALWAYS, ...edited(some, changes)]
  const got = bring(protocolOf(old), protocolOf(old.toSpliced(at, 0, ours)), protocolOf(now))
  if (got === null) return
  // Our event stays between the same two.
  const next = now.findIndex(({type}) => type === old[at]?.type)
  expect(got).toBe(protocolOf(now.toSpliced(next < 0 ? now.length : next, 0, ours)))
}))

fuzz('it’s never left out only because Sable has new events somewhere else', 300, fc.property(fc.array(fields, {minLength: 8, maxLength: 12}), fields, fc.array(fields, {maxLength: 3}), fc.array(fields, {minLength: 1, maxLength: 3}), (all, own, before, after) => {
  // Sable has each of our fields too. With a new one, all lines of its events would be in our patch.
  const old = [...ALWAYS, make('all', fieldsOf(FIELDS), true), ...all.map((each, i) => make(`t${i}`, each, true))]
  const add = (list, name) => list.map((each, i) => make(`${name}${i}`, {...each, [`${name}${i}`]: 'string'}, true))
  const now = [...old.slice(0, 2), ...add(before, 'x'), ...old.slice(2), ...add(after, 'y')]
  const withOurs = list => list.toSpliced(list.findIndex(({type}) => type === 't4'), 0, make('ours', own, true))
  expect(bring(protocolOf(old), protocolOf(withOurs(old)), protocolOf(now))).toBe(protocolOf(withOurs(now)))
}))
