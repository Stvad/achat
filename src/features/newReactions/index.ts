import {backgroundFacet, roomSignsFacet, timelineButtonsFacet, type BackgroundWork, type TimelineNow} from '@/app/extensionPoints'
import {readRoute} from '@/app/route'
import type {NewReaction} from '@/chat/api'
import {HEART} from './words'

/** The newest reaction to each message of yours with one that you haven't seen. In a thread, only its own. */
const unseenIn = ({chat, roomId}: Pick<TimelineNow, 'chat' | 'roomId'>): NewReaction[] => {
  const {here} = chat.threads
  const all = chat.newReactions.unseen(roomId).filter(({threadId, eventId, isJustNow}) => !isJustNow && (here === null || threadId === here || eventId === here))
  return all.filter(({eventId}, i) => all.findIndex(other => other.eventId === eventId) === i)
}

/** How often somebody pressed the button for each. One that can't be shown must not hold up the others. */
const presses = new Map<string, number>()

const followRoom: BackgroundWork['start'] = chat => {
  const tell = () => chat.newReactions.lookingAt(document.visibilityState === 'visible' ? readRoute(location.hash).roomId : null)
  tell()
  addEventListener('hashchange', tell)
  document.addEventListener('visibilitychange', tell)
  return () => {
    removeEventListener('hashchange', tell)
    document.removeEventListener('visibilitychange', tell)
  }
}

/** What the list says of one is in `roomWords.ts`, and how it looks under its message in `reactions`. */
export const newReactionsFeature = [
  roomSignsFacet.of({id: 'new-reaction', sign: ({room}) => (room.newReaction ? {text: HEART, label: 'New reaction'} : null)}),
  timelineButtonsFacet.of({
    id: 'new-reaction',
    show: at => {
      const {length: count} = unseenIn(at)
      return count ? {text: HEART, label: `Go to ${count > 1 ? `the last of ${count} messages` : 'the message'} with a new reaction`, count: count > 1 ? count : 0} : null
    },
    run: async ({goToId, ...at}) => {
      const [next] = unseenIn(at).map(({eventId, at: time}) => ({eventId, id: `${eventId} ${time}`})).toSorted((one, other) => (presses.get(one.id) ?? 0) - (presses.get(other.id) ?? 0))
      if (!next) return
      const before = presses.get(next.id) ?? 0
      presses.set(next.id, before + 1)
      if (!await goToId(next.eventId)) throw new Error('Something before that message is still unread, and would count as read.')
      // The first time, it counts as seen once it's on the screen. It never was, if somebody has to go there again.
      if (before > 0) at.chat.newReactions.seen(at.roomId, next.eventId)
    },
  }),
  backgroundFacet.of({id: 'new-reactions', start: followRoom}),
]
