import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {inTime} from './people'
import {fieldsOf} from './raw'

/** The event is on this device already, unless it has been cleared just now. */
const LOOK_MS = 3000

/** The list of messages can't say which are new: older ones are loaded into it, and missed ones come late. The engine
 *  tells of those that this person would be notified about. */
export const createArrivals = ({engine}: ChatCore): ChatApi['arrivals'] => {
  /** Reactions to one's own messages notify too (src/chat/reactionRule.ts), and the engine doesn't say which one it is. If nobody can tell, it's taken for a message. */
  const isReaction = async (roomId: string, eventId: string) => {
    const {source} = await engine.rpc.timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false})
    return fieldsOf(JSON.parse(source)).type === 'm.reaction'
  }
  return {
    watch: listener => {
      let isOver = false
      /** So that they're told in the order they came. */
      let turn: Promise<void> = Promise.resolve()
      const stop = engine.onEvent(event => {
        if (event.type !== 'notification') return
        const {room_id: roomId, event_id: eventId, sender, body, mention} = event.notification
        if (eventId === null) return // an invitation
        const looked = inTime(isReaction(roomId, eventId), false, LOOK_MS)
        turn = turn.then(async () => {
          if (await looked || isOver) return
          try {
            // All get the same one, so nobody may change it, or an extension could tell the next one something else.
            listener(Object.freeze({roomId, eventId, senderId: sender, text: body, mention}))
          } catch (error) {
            console.warn('Something couldn’t take in a new message', error) // the engine has more to tell
          }
        })
      })
      return () => {
        isOver = true
        stop()
      }
    },
  }
}
