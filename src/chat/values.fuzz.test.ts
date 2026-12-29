import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {learnFrom, toContent} from './values'

type Values = Parameters<typeof learnFrom>[0]
const PEOPLE = ['@a:x', '@b:x', '@c:x', '@d:x']
/** Somebody presses, and has heard of all but the last few events, apart from their own. */
const presses = fc.array(fc.record({by: fc.nat(PEOPLE.length - 1), late: fc.nat(3), name: fc.constantFrom('n', 'm')}), {minLength: 1, maxLength: 40})
const learned = (events: readonly unknown[]): Values => {
  const values: Values = new Map()
  events.forEach(event => learnFrom(values, event))
  return values
}
const counts = (values: Values) => Object.fromEntries([...values].flatMap(([name, byPerson]) => [...byPerson].map(([person, {value}]) => [`${name} ${person}`, value])))

fuzz('counts every press, whoever pressed at once, from only the newest events, in any order and however often they come', 300,
  fc.property(presses, fc.integer({min: 4, max: 40}), fc.infiniteStream(fc.nat()), (steps, kept, order) => {
    const events: unknown[] = []
    const pressed: Record<string, number> = {}
    for (const {by, late, name} of steps) {
      const sender = PEOPLE[by]
      const values = learned(events.filter((event, i) => (event as {sender: string}).sender === sender || i < events.length - late))
      const count = pressed[`${name} ${sender}`] = (pressed[`${name} ${sender}`] ?? 0) + 1
      const byPerson = values.get(name) ?? new Map()
      values.set(name, byPerson.set(sender, {at: (byPerson.get(sender)?.at ?? 0) + 1, value: count, isOwnWord: true}))
      events.push({type: 'dev.achat.value', sender, content: toContent(values, sender)})
    }
    const newest = events.slice(-kept)
    const shuffled = [...newest, ...newest].map(event => ({event, at: order.next().value as number})).sort((one, other) => one.at - other.at).map(({event}) => event)
    expect(counts(learned(shuffled))).toEqual(pressed)
  }))
