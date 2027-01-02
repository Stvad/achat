import {expect, it} from 'vitest'
import type {StateOfOne} from '@/app/context'
import type {OwnExtension} from '@/chat/api'
import {cardOf, type Card, type Place} from './card'

const sent = {senderId: '@claude:x', mine: false, sentAt: 10, edited: false}
const from = {id: '@claude:x', name: 'Claude', isChanged: false, isSure: true, sentAt: 10}
const own: Place = {id: 'mine', carried: null, rooms: null, hash: 'mine', isOn: true}
const garden: Place = {id: '!g:x x', carried: {roomId: '!g:x', id: 'x', eventId: '$1'}, rooms: ['!g:x'], hash: 'garden', isOn: true}

/** What a test says of the world besides the places. By default nothing is the same, and all that's on works. */
interface World {
  over?: Partial<typeof sent>
  /** The ids of those that have this code, and of those of which nobody can tell. */
  same?: readonly string[]
  unclear?: readonly string[]
  kind?: StateOfOne['kind']
  whose?: OwnExtension['from']
  isNameless?: boolean
  rooms?: readonly string[]
}
it.each<[string, readonly Place[], World, Card]>([
  ['they have none', [], {}, {kind: 'none'}],
  ['they have none, and a chat has one', [], {rooms: ['!g:x', '!h:x']}, {kind: 'there', roomId: '!g:x'}],
  ['a chat’s one is off for them', [{...garden, isOn: false}], {rooms: ['!g:x'], same: [garden.id]}, {kind: 'there', roomId: '!g:x'}],
  ['a chat’s one is off for them, and it isn’t known whether the chat has it still', [{...garden, isOn: false}], {}, {kind: 'none'}],
  ['theirs is another', [own], {rooms: ['!g:x']}, {kind: 'another', isOlder: false}],
  ['theirs is another, from somebody else', [own], {whose: {...from, id: '@bob:x'}}, {kind: 'another', isOlder: false}],
  ['theirs was sent later, by whomever', [own], {whose: {...from, id: '@bob:x', sentAt: 11}}, {kind: 'another', isOlder: true}],
  ['the chat’s one that’s on is another', [garden], {}, {kind: 'another', isOlder: false}],
  ['theirs is the same', [own], {same: ['mine']}, {kind: 'same', place: own, is: 'on'}],
  ['theirs is the same, and waits for them on this device', [own], {same: ['mine'], kind: 'waiting'}, {kind: 'same', place: own, is: 'waiting'}],
  ['theirs is the same, and off', [{...own, isOn: false}], {same: ['mine'], kind: 'off'}, {kind: 'same', place: {...own, isOn: false}, is: 'off'}],
  ['theirs is the same, and broke', [own], {same: ['mine'], kind: 'broken'}, {kind: 'same', place: own, is: 'not working'}],
  ['theirs is the same, and its code isn’t on this device', [own], {same: ['mine'], kind: 'missing'}, {kind: 'same', place: own, is: 'not working'}],
  ['theirs is the same, and the server lost its code', [own], {same: ['mine'], kind: 'lost'}, {kind: 'same', place: own, is: 'not working'}],
  ['the chat’s one that’s on is the same', [garden], {same: [garden.id]}, {kind: 'same', place: garden, is: 'on'}],
  ['one of two versions is the same', [own, garden], {same: [garden.id]}, {kind: 'same', place: garden, is: 'on'}],
  ['it’s the one that they changed', [own], {whose: {...from, isChanged: true}}, {kind: 'changed'}],
  ['it’s their own message that they changed it from', [own], {over: {mine: true, senderId: '@me:x'}, whose: {...from, isChanged: true}}, {kind: 'changed'}],
  ['they changed one from somebody else at the same moment', [own], {over: {senderId: '@bob:x'}, whose: {...from, isChanged: true}}, {kind: 'another', isOlder: false}],
  ['they changed it, and then its sender changed the message', [own], {over: {edited: true}, whose: {...from, isChanged: true}}, {kind: 'another', isOlder: false}],
  ['the code of theirs isn’t here', [own], {unclear: ['mine']}, {kind: 'unknown'}],
  ['the code of one isn’t here, and another is the same', [own, garden], {unclear: ['mine'], same: [garden.id]}, {kind: 'same', place: garden, is: 'on'}],
  ['a chat’s one that’s off isn’t here', [{...garden, isOn: false}], {unclear: [garden.id]}, {kind: 'none'}],
  ['one that’s on has no name yet', [], {isNameless: true}, {kind: 'unknown'}],
])('says what the code under a message is to them: %s', (_, places, {over, same = [], unclear = [], kind = 'on', whose = null, isNameless = false, rooms = []}, card) => {
  expect(cardOf(places, {...sent, ...over}, {isSame: ({id}) => (unclear.includes(id) ? null : same.includes(id)), stateOf: () => kind, fromOf: () => whose, isNameless, rooms})).toEqual(card)
})

it('leads to the one that’s on, if they have it twice', () => {
  const off = {...own, isOn: false}
  expect(cardOf([off, garden], sent, {isSame: () => true, stateOf: ({isOn}) => (isOn ? 'on' : 'off'), fromOf: () => null, isNameless: false, rooms: []})).toEqual({kind: 'same', place: garden, is: 'on'})
})
