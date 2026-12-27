import {expect, it} from 'vitest'
import {isForPerson, isOnItsWay, isToBeLetGo, nextState, type ChangeEvent, type ChangeState} from './changeStates'

const STATES: ChangeState[] = ['waiting', 'sending', 'doubtful', 'refused', 'dropped', 'free']
// By row what happens, by column the state before. A dot: nothing changes.
const TABLE = `
                 waiting   sending   doubtful  refused   dropped   free
  goes out       sending   .         sending   .         .         .
  accepted       .         gone      gone      gone      gone      .
  refused        .         refused   refused   .         .         .
  let go         .         free      free      free      gone      .
  not there      .         .         gone      free      gone      .
  start          .         .         sending   .         .         .
  passed         gone      doubtful  .         .         .         .
  silent         .         doubtful  .         .         .         .
  newer answered gone      dropped   dropped   dropped   .         gone
  decided        .         .         .         dropped   .         gone
  deleted        .         .         .         dropped   .         gone
  said           .         .         .         .         .         gone
  room left      gone      gone      gone      gone      gone      gone
`
const cases = TABLE.trimEnd().split('\n').slice(2).flatMap(line =>
  line.slice(17).trim().split(/ +/).map((next, i) => [STATES[i], line.slice(0, 17).trim() as ChangeEvent, next === '.' ? STATES[i] : next] as const))

it('has a case for every state and event', () => {
  expect(cases).toHaveLength(6 * 13)
  expect(cases.every(([, , next]) => next === 'gone' || STATES.includes(next as ChangeState))).toBe(true)
})

it.each(cases)('%s, then “%s”: %s', (state, event, next) => {
  expect(nextState(state, event, true)).toBe(next)
  // Without words there's nothing to decide about, but the engine still has to let go.
  expect(nextState(state, event, false)).toBe(next === state ? (state === 'refused' ? 'dropped' : state === 'free' ? 'gone' : state) : next === 'refused' ? 'dropped' : next === 'free' ? 'gone' : next)
})

const EVENTS = [...new Set(cases.map(([, event]) => event))]

it('goes only once the engine can’t have it any more, unless the room is left', () => {
  // The two that say so without asking: it was sent, or the engine is past it.
  const says: ChangeEvent[] = ['accepted', 'let go', 'not there', 'passed', 'room left']
  for (const state of STATES) for (const event of EVENTS)
    if (nextState(state, event, true) === 'gone') expect(state === 'free' || state === 'waiting' || says.includes(event), `${state}, ${event}`).toBe(true)
})

it('always gets to an end, whatever the engine and the person say', () => {
  for (const state of STATES) {
    let now: ChangeState | 'gone' = state
    for (const event of ['goes out', 'silent', 'not there', 'let go', 'decided'] as const) if (now !== 'gone') now = nextState(now, event, true)
    expect(now, state).toBe('gone')
  }
})

it('is on its way, or for the person, or the engine’s to let go of', () => {
  expect(STATES.filter(isOnItsWay)).toEqual(['waiting', 'sending', 'doubtful'])
  expect(STATES.filter(isForPerson)).toEqual(['refused', 'free'])
  expect(STATES.filter(isToBeLetGo)).toEqual(['doubtful', 'refused', 'dropped'])
})
