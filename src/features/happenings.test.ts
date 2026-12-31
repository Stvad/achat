import {expect, it} from 'vitest'
import {formatTime} from '@/app/dates'
import {happeningWordsFacet} from '@/app/extensionPoints'
import type {Happening, HappeningPerson} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {happeningsFeature} from './happenings'

const [ann, bea, cem, me] = ['Ann', 'Bea', 'Cem', 'Me'].map((name): HappeningPerson => ({id: `@${name}:x`, name, me: name === 'Me'}))
const words = resolveFacetRuntimeSync([happeningsFeature]).read(happeningWordsFacet)
/** With what others chose in brackets. */
const say = (kind: Happening['kind'], people: HappeningPerson[], by: HappeningPerson | null = null, name: string | null = null) =>
  words.find(({id}) => id === kind)!.say(people.map((person, i) => ({id: `${i}`, kind, at: 1, person, by: by ?? person, name, after: null}))).map(part => (typeof part === 'string' ? part : `[${part.theirs}]`)).join('')

it('says who came and went, each once', () => {
  expect(say('joined', [ann])).toBe('[Ann] joined')
  expect(say('joined', [ann, me])).toBe('[Ann] and you joined')
  expect(say('left', [ann, bea, ann, cem])).toBe('[Ann], [Bea] and [Cem] left')
  expect(say('left', [me])).toBe('You left')
  expect(say('unclear', [ann])).toBe('[Ann] may have joined or left, but the details are gone')
})

it('says who made somebody go', () => {
  expect(say('removed', [bea, cem], ann)).toBe('[Ann] removed [Bea] and [Cem]')
  expect(say('removed', [me], ann)).toBe('[Ann] removed you')
  expect(say('banned', [bea], me)).toBe('You banned [Bea]')
})

it('says what the conversation is called now', () => {
  expect(say('named', [ann], null, 'Lake')).toBe('[Ann] named this conversation [Lake]')
  expect(say('named', [me])).toBe('You took away this conversation’s name')
  expect(say('encrypted', [ann])).toBe('[Ann] turned on encryption')
})

it('says when somebody called, and that achat can’t', () => {
  const at = (hour: number) => new Date(2026, 5, 10, hour, 10).getTime()
  const calledBy = (by: HappeningPerson, ...hours: number[]) => words.find(({id}) => id === 'called')!.say(hours.map((hour, i) => ({id: `${i}`, kind: 'called', at: at(hour), person: by, by, name: null, after: null})))
  const called = (...hours: number[]) => calledBy(ann, ...hours)
  expect(called(17)).toEqual([{theirs: 'Ann'}, ` called at ${formatTime(at(17))}. achat can’t take calls yet`])
  expect(called(17, 18, 19)).toEqual([{theirs: 'Ann'}, ` called 3 times, the last at ${formatTime(at(19))}. achat can’t take calls yet`])
  expect(calledBy(me, 17), 'which another app could').toEqual(['You', ` called at ${formatTime(at(17))}`])
})

it('keeps extensions from hiding who can read along', () => {
  expect(words.filter(({fixed}) => fixed).map(({id}) => id)).toEqual(['joined', 'unclear', 'encrypted'])
})
