import {expect, it} from 'vitest'
import {bridgedChatIn, friendIn, helpersIn, standInOf} from './bridge'

const [ME, SERVER] = ['@me:x', 'bridge.example.org']
const [BOT, FRIEND, OWN] = ['bot', 'friend', 'own'].map(name => `@${name}:${SERVER}`)
const member = (id: string, membership = 'join', sender = id) => ({type: 'm.room.member', state_key: id, sender, content: {membership}})
const bridge = (over: object = {}, {sender = BOT, key = 'facebook/7', channel = {}} = {}) =>
  ({type: 'm.bridge', state_key: key, sender, content: {protocol: {id: 'facebook'}, channel: {id: '7', ...channel}, 'com.beeper.room_type': 'dm', ...over}})
const helpers = (ids: unknown = [BOT, OWN], sender = BOT) => ({type: 'io.element.functional_members', state_key: '', sender, content: {service_members: ids}})
const ALL = [ME, BOT, FRIEND, OWN].map(id => member(id))

it.each([
  ['a chat of two', [bridge()], {server: SERVER, isOfTwo: true, isRequest: false}],
  ['a group, of which the bridge says nothing', [bridge({'com.beeper.room_type': undefined})], {server: SERVER, isOfTwo: false, isRequest: false}],
  ['a small group elsewhere', [bridge({'com.beeper.room_type.v2': 'group_dm'})], {server: SERVER, isOfTwo: false, isRequest: false}],
  ['a chat of two of a newer bridge', [bridge({'com.beeper.room_type.v2': 'dm'})], {server: SERVER, isOfTwo: true, isRequest: false}],
  ['a request', [bridge({}, {channel: {'com.beeper.message_request': true}})], {server: SERVER, isOfTwo: true, isRequest: true}],
  ['somebody else’s word', [bridge({}, {sender: '@eve:example.org'})], {server: 'example.org', isOfTwo: true, isRequest: false}],
  ['two bridges on one server that don’t agree', [bridge(), bridge({'com.beeper.room_type': undefined}, {key: 'other'})], {server: SERVER, isOfTwo: false, isRequest: false}],
  ['words from two servers', [bridge(), bridge({}, {key: 'other', sender: '@eve:example.org'})], null],
  ['nothing', [], null],
  ['a bridge that has left', [{...bridge(), content: {}}], null],
  ['no sender', [{...bridge(), sender: undefined}], null],
])('reads %s', (_, state, expected) => {
  expect(bridgedChatIn([...ALL, ...state])).toEqual(expected)
})

it.each([
  ['one is left', [helpers()], ALL, FRIEND],
  ['they’re only invited yet', [helpers()], [...ALL.filter(({state_key: id}) => id !== FRIEND), member(FRIEND, 'invite')], FRIEND],
  ['others have left', [helpers()], [...ALL, member(`@gone:${SERVER}`, 'leave')], FRIEND],
  ['a third is there', [helpers()], [...ALL, member(`@third:${SERVER}`)], null],
  ['a third is invited', [helpers()], [...ALL, member('@guest:example.org', 'invite')], null],
  ['nobody is left', [helpers([BOT, OWN, FRIEND])], ALL, null],
  ['nothing says who helps', [], ALL, null],
  ['somebody from elsewhere says who helps', [helpers([BOT, OWN], '@eve:example.org')], ALL, null],
  ['somebody from elsewhere is called a helper', [helpers([BOT, OWN, '@guest:example.org'])], [...ALL, member('@guest:example.org')], null],
  ['the one who is left isn’t from the bridge', [helpers([BOT, OWN, FRIEND])], [...ALL, member('@guest:example.org')], null],
  ['it makes no sense', [helpers('everyone')], ALL, null],
])('finds the friend if %s', (_, said, members, expected) => {
  expect(friendIn([...members, ...said], ME, SERVER)).toBe(expected)
})

it('names those who help by their server', () => {
  expect([...helpersIn([helpers([BOT, 7, null, OWN, '@guest:example.org', 'x'])], SERVER)]).toEqual([BOT, OWN])
})

it.each([
  ['the one in the room', [bridge(), helpers(), ...ALL], OWN],
  ['nobody if there’s only the bot', [bridge(), helpers([BOT]), ...ALL], null],
  ['nobody on the word of somebody other than the bot', [bridge(), helpers([BOT, OWN], FRIEND), ...ALL], null],
  ['nobody if it could be one of several, such as an assistant that wrote there', [bridge(), helpers([BOT, OWN, `@ai:${SERVER}`]), ...ALL, member(`@ai:${SERVER}`)], null],
  ['nobody if it could be one of several, also if only one is there', [bridge(), helpers([BOT, OWN, `@ai:${SERVER}`]), ...ALL], null],
  ['nobody who isn’t there', [bridge(), helpers(), ...ALL.filter(({state_key: id}) => id !== OWN), member(OWN, 'invite')], null],
])('takes for the account that stands for this person %s', (_, state, expected) => {
  expect(standInOf(state, SERVER)).toBe(expected)
})
