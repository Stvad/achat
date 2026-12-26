import type {ChatApi} from './api'
import type {ChatCore} from './core'

/** The list of messages can't say which are new: older ones are loaded into it, and missed ones come late. The engine
 *  tells of those that this person would be notified about. */
export const createArrivals = ({engine}: ChatCore): ChatApi['arrivals'] => ({
  watch: listener => engine.onEvent(event => {
    if (event.type !== 'notification') return
    const {room_id: roomId, event_id: eventId, sender, sender_name, body, mention} = event.notification
    if (eventId === null) return // an invitation
    listener({roomId, eventId, senderId: sender, senderName: sender_name ?? sender, text: body, mention})
  }),
})
