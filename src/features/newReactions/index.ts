import {backgroundFacet, roomSignsFacet, timelineButtonsFacet, type BackgroundWork, type TimelineNow} from '@/app/extensionPoints'
import {readRoute} from '@/app/route'
import {HEART} from './words'

/** Your messages with reactions that you haven't seen, the one with the newest first. In a thread, only its own. */
const unseenIn = ({chat, roomId}: Pick<TimelineNow, 'chat' | 'roomId'>): string[] => {
  const {here} = chat.threads
  return [...new Set(chat.newReactions.unseen(roomId).filter(({threadId, eventId}) => here === null || threadId === here || eventId === here).map(({eventId}) => eventId))]
}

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
    run: ({goToId, ...at}) => {
      const [eventId] = unseenIn(at)
      if (eventId === undefined) return
      goToId(eventId)
      // Not only once it's on the screen: it may not be found, and the next press is for the next one.
      at.chat.newReactions.seen(at.roomId, eventId)
    },
  }),
  backgroundFacet.of({id: 'new-reactions', start: followRoom}),
]
