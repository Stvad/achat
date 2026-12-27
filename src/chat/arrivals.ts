import type {ChatApi} from './api'
import type {ChatCore} from './core'

/** The list of messages can't say which are new: older ones are loaded into it, and missed ones come late. The engine
 *  tells of those that this person would be notified about. */
export const createArrivals = ({engine}: ChatCore): ChatApi['arrivals'] => ({
  watch: listener => engine.onEvent(event => {
    if (event.type !== 'notification') return
    const {room_id: roomId, event_id: eventId, sender, body, mention} = event.notification
    if (eventId === null) return // an invitation
    try {
      // All get the same one, so nobody may change it, or an extension could tell the next one something else.
      listener(Object.freeze({roomId, eventId, senderId: sender, text: body, mention}))
    } catch (error) {
      console.warn('Something couldn’t take in a new message', error) // the engine has more to tell
    }
  }),
})
