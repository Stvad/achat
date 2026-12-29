import type {BridgedChat} from './api'
import {PERSON_ID, serverOf} from './address'
import {fieldsOf} from './raw'
import type {StateEvent} from './unstarted'

const isText = (value: unknown) => typeof value === 'string' && value !== ''

/** What a bridge says of a chat in `m.bridge`, as mautrix's write it. Null if it's something that no bridge would say. */
export const bridgeSays = (content: unknown): {isOfTwo: boolean; isRequest: boolean} | null => {
  const {protocol, channel, 'com.beeper.room_type': type} = fieldsOf(content)
  const [{id: network}, {id, 'com.beeper.message_request': mark}] = [fieldsOf(protocol), fieldsOf(channel)]
  // The mark is left out if it's none. Anything but a clear no counts as one.
  return isText(network) && isText(id) ? {isOfTwo: type === 'dm', isRequest: mark !== undefined && mark !== false} : null
}

/** Which bridge a room is from, by who said so and not by what they say. Null if that isn't one server, or it makes no sense. */
export const bridgedChatIn = (state: readonly StateEvent[]): BridgedChat | null => {
  const events = state.filter(({type}) => type === 'm.bridge')
  const chats = events.map(({content}) => bridgeSays(content))
  const servers = new Set(events.map(({sender}) => (typeof sender === 'string' && PERSON_ID.test(sender) ? serverOf(sender) : null)))
  const [server] = servers
  if (!server || servers.size > 1 || !chats.every(chat => chat !== null)) return null
  return {server, isOfTwo: chats.every(({isOfTwo}) => isOfTwo), isRequest: chats.some(({isRequest}) => isRequest)}
}

/** Who isn't a person of their own there: the bridge's bot, and the account that stands for this person. Whoever has the rights in a room can
 *  write that, so it counts only from an account on `server`, and only for accounts there. */
export const helpersIn = (state: readonly StateEvent[], server: string): ReadonlySet<string> => {
  const isThere = (id: unknown): id is string => typeof id === 'string' && PERSON_ID.test(id) && serverOf(id) === server
  const said = state.find(({type, state_key: key, sender}) => type === 'io.element.functional_members' && key === '' && isThere(sender))
  const {service_members: ids} = fieldsOf(said?.content)
  return new Set(Array.isArray(ids) ? ids.filter(isThere) : [])
}

/** The one person whom a chat of two from the bridge on `server` is with. Null if that isn't clear. */
export const friendIn = (state: readonly StateEvent[], userId: string, server: string): string | null => {
  const helpers = helpersIn(state, server)
  const others = state.flatMap(({type, state_key: id, content}) =>
    (type === 'm.room.member' && typeof id === 'string' && id !== userId && !helpers.has(id) && ['join', 'invite'].includes(content?.membership as string) ? [id] : []))
  return others.length === 1 && serverOf(others[0]) === server ? others[0] : null
}
