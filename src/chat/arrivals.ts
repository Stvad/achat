import type {ChatApi, TrustIssue} from './api'
import type {ChatCore} from './core'
import {inTime} from './people'
import {fieldsOf} from './raw'
import {readSource} from './replies'
import {trustIssueIn, UNCHECKED} from './trust'

/** The engine asks the server for the message again, and what isn't checked isn't answered by an extension. */
const LOOK_MS = 15_000

/** `text` is as a quote of it would have it, on one line, and empty for what has no words, such as a poll. */
interface Looked {sender: string; text: string; issue: TrustIssue | null}

/** The list of messages can't say which are new: older ones are loaded into it, and missed ones come late. The engine
 *  tells of those that this person would be notified about. */
export const createArrivals = (core: ChatCore): ChatApi['arrivals'] => {
  const {engine} = core
  /** Reactions to one's own messages notify too (src/chat/reactionRule.ts), and the engine doesn't say what it tells of. Nobody hears of those.
   *  What's checked and what's handed over have to be the same message, so its sender and words come from here. */
  const look = (roomId: string, eventId: string): Promise<Looked | 'reaction' | null> => inTime(
    engine.rpc.timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false}).then(found => {
      const {type, sender} = fieldsOf(JSON.parse(found.source))
      if (type === 'm.reaction') return 'reaction'
      if (typeof type !== 'string' || typeof sender !== 'string') return null
      return {sender, text: readSource(found.source)?.text ?? '', issue: trustIssueIn(core, roomId, found)}
    }), null, LOOK_MS)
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
          const isSame = found?.sender === sender
          const issue = isSame ? found.issue : UNCHECKED
          // The same words, but with their lines, which a quote has none of.
          const text = !found || body.replace(/\s+/g, ' ').trim() === found.text ? body : found.text
          try {
            // Everyone gets the same one, and where an answer goes mustn't change.
            listener(Object.freeze({roomId, eventId, senderId: found?.sender ?? sender, text, mention, trustIssue: issue && Object.freeze({...issue})}))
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
