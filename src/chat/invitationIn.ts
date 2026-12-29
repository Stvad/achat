import type {WaitingInvitation} from './api'
import type {ChatCore} from './core'
import {PERSON_ID} from './address'
import {bridgeSays} from './bridge'
import {inTime} from './people'
import {fieldsOf} from './raw'
import {within} from './until'

/** It's on this device already, so it normally takes no time. */
const LOOK_MS = 5000

/** What the engine has of an invitation: the event with which the server told of it. Null if there's none, or it doesn't say who sent it.
 *  The list of rooms takes a moment longer until it knows that one is to a direct chat. */
export const invitationIn = async ({engine: {rpc}, userId}: Pick<ChatCore, 'engine' | 'userId'>, roomId: string): Promise<{from: string; isDirect: boolean} | null> => {
  const [event] = await inTime(rpc.room_state.eventsRaw({room_id: roomId, event_type: 'm.room.member', state_key: userId}), [], LOOK_MS)
  const {sender, content} = fieldsOf(event)
  const {membership, is_direct: isDirect} = fieldsOf(content)
  return membership === 'invite' && typeof sender === 'string' && PERSON_ID.test(sender) ? {from: sender, isDirect: isDirect === true} : null
}

/** What a bridge says of a chat in the invitation to it, if the server it runs on adds that to invitations. Whoever made the room can write
 *  anything there. Null if there's nothing, or something that no bridge would say. Rejects if the engine can't say. */
export const bridgedIn = async ({engine: {rpc}}: Pick<ChatCore, 'engine'>, roomId: string): Promise<WaitingInvitation['bridged']> => {
  const events = await within(LOOK_MS, rpc.room_state.eventsRaw({room_id: roomId, event_type: 'm.bridge'}), 'What the bridge says took too long.')
  const chats = events.map(event => bridgeSays(fieldsOf(event).content))
  return chats.length && chats.every(chat => chat !== null) ? {isRequest: chats.some(({isRequest}) => isRequest)} : null
}
