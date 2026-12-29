import type {ChatCore} from './core'
import {PERSON_ID} from './address'
import {inTime} from './people'
import {fieldsOf} from './raw'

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
