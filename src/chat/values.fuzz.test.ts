import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {together} from './values'

const PEOPLE = ['@a:x', '@b:x', '@c:x', '@d:x']
/** Each step, somebody presses. They know of all but the last few of the others' events. */
const presses = fc.array(fc.record({by: fc.nat(PEOPLE.length - 1), late: fc.nat(3)}), {minLength: 1, maxLength: 40})

fuzz('counts every press, whoever pressed at once, also from only the newest events', 300, fc.property(presses, fc.integer({min: 4, max: 40}), (steps, kept) => {
  type Entry = Parameters<typeof together>[0][number]
  const events: Entry[] = []
  const pressed = new Map<string, number>()
  for (const {by, late} of steps) {
    const sender = PEOPLE[by]
    const known = events.filter((event, i) => event.sender === sender || i < events.length - late)
    const mine = (pressed.get(sender) ?? 0) + 1
    pressed.set(sender, mine)
    events.push({sender, values: new Map([['n', new Map(together(known).get('n')).set(sender, mine)]])})
  }
  // With at least four of the newest there's always one by somebody who knew of all that came before those.
  expect(new Map(together(events.slice(-kept)).get('n'))).toEqual(pressed)
}))
