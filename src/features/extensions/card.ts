import type {Extensions, StateOfOne} from '@/app/context'
import type {Message, OwnExtension} from '@/chat/api'
import {OFF} from './Shown'

export type Place = ReturnType<Extensions['own']['placesOf']>[number]

/** Where they have one with this name. Not in a chat that's open and has it no more. */
export const placesIn = (own: Extensions['own'], name: string): readonly Place[] => own.placesOf(name).filter(({carried}) => !carried || own.ofRooms.has(carried.roomId, carried) !== false)

/** What the code under a message is to what the person has with its name. Whoever sent it makes no difference.
 *
 *  `unknown`: achat can't tell yet. `there`: they don't have it, but a chat of theirs has one with this name. `changed`: they have it, with changes of their own. */
export type Card =
  | {kind: 'unknown' | 'none' | 'changed'}
  | {kind: 'there'; roomId: string}
  | {kind: 'another'; isOlder: boolean}
  | {kind: 'same'; place: Place; is: 'on' | 'off' | 'waiting' | 'not working'}
const NOT_WORKING: readonly StateOfOne['kind'][] = ['slow', 'broken', 'failed', 'missing', 'lost']
/** Whether they have one that's on, and nobody knows its name yet. */
export const hasNameless = (own: Extensions['own']): boolean => own.ofRooms.on().some(({roomId, id}) => own.nameOf(own.whole().find(each => each.id === own.ofRooms.idOf(roomId, {id}))!) === '')

/** `places` are all that they have with this name (`placesIn`). `isSame` says whether the code of one is this, and null if that can't be told, such as while it isn't on this device.
 *  `isNameless` is `hasNameless`. `rooms` are chats with one of this name. */
export const cardOf = (places: readonly Place[], {senderId, mine, sentAt, edited}: Pick<Message, 'senderId' | 'mine' | 'sentAt' | 'edited'>, {isSame, stateOf, fromOf, isNameless, rooms}: {
  isSame: (place: Place) => boolean | null
  stateOf: (place: Place) => StateOfOne['kind']
  fromOf: (place: Place) => OwnExtension['from']
  isNameless: boolean
  rooms: readonly string[]
}): Card => {
  const theirs = places.filter(({carried, isOn}) => !carried || isOn) // a chat's that's off is the chat's, and not theirs
  const same = theirs.filter(each => isSame(each) === true)
  const place = same.find(each => !OFF.includes(stateOf(each))) ?? same.at(0)
  if (place) return {kind: 'same', place, is: stateOf(place) === 'waiting' ? 'waiting' : OFF.includes(stateOf(place)) ? 'off' : NOT_WORKING.includes(stateOf(place)) ? 'not working' : 'on'}
  if (isNameless || theirs.some(each => isSame(each) === null)) return {kind: 'unknown'}
  const froms = theirs.map(fromOf)
  if (froms.some(from => from?.isChanged && !edited && from.sentAt === sentAt && (mine || from.id === senderId))) return {kind: 'changed'}
  // By the server's clock, so that's only for what the button says.
  if (theirs.length) return {kind: 'another', isOlder: froms.some(from => from?.sentAt !== undefined && sentAt < from.sentAt)}
  return rooms.length ? {kind: 'there', roomId: rooms[0]} : {kind: 'none'}
}
