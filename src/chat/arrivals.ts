import type {ChatApi, TrustIssue} from './api'
import type {ChatCore} from './core'
import {inTime} from './people'
import {fieldsOf} from './raw'
import {readSource} from './replies'
import {trustIssueIn, UNCHECKED} from './trust'

/** The engine asks the server for the message again, and what isn't checked isn't answered by an extension. */
const LOOK_MS = 15_000

interface Looked {said: {sender: string; text: string} | null; issue: TrustIssue | null}
const NOT_READ: Looked = {said: null, issue: UNCHECKED}

/** The list of messages can't say which are new: older ones are loaded into it, and missed ones come late. The engine
 *  tells of those that this person would be notified about. */
export const createArrivals = (core: ChatCore): ChatApi['arrivals'] => {
  const {engine} = core
  /** Reactions to one's own messages notify too (src/chat/reactionRule.ts), and the engine doesn't say what it tells of. Nobody hears of those.
   *  What's checked and what's handed over have to be the same message, so its sender and words come from here. */
  const look = (roomId: string, eventId: string): Promise<Looked | 'reaction'> => inTime(
    engine.rpc.timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false}).then(found => {
      const {type} = fieldsOf(JSON.parse(found.source))
      if (type === 'm.reaction') return 'reaction'
      const said = readSource(found.source)
      return said ? {said, issue: trustIssueIn(core, roomId, found)} : NOT_READ
    }), NOT_READ, LOOK_MS)
  return {
    watch: (listener, isHeard = () => true) => {
      let isOver = false
      /** Keeps them in the order they came. */
      let last = Promise.resolve()
      const stop = engine.onEvent(event => {
        if (event.type !== 'notification') return
        const {room_id: roomId, event_id: eventId, sender, body, mention} = event.notification
        if (eventId === null || !isHeard(roomId)) return // null is an invitation
        const looked = look(roomId, eventId)
        last = last.then(async () => {
          const found = await looked
          if (isOver || found === 'reaction') return
          const {said, issue} = found
          try {
            // Everyone gets the same one, and where an answer goes mustn't change.
            listener(Object.freeze({roomId, eventId, senderId: said?.sender ?? sender, text: said?.text ?? body, mention, trustIssue: issue && Object.freeze({...issue})}))
          } catch (error) {
            console.warn('Something couldn’t take in a new message', error) // there are more to tell of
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
