import {timelineButtonsFacet, type TimelineNow} from '@/app/extensionPoints'

/** What's new further down, and what they jumped over, because going to the newest is done with that, too. Mentions have a button of their own. The messages around an old one don't have it, so there the room has to say. */
const newsIn = ({chat, roomId, below, skipped}: TimelineNow): {count: number; hasDot: boolean; words: string} => {
  const room = chat.around.here === null ? null : chat.room(roomId)
  const count = room ? room.unreadInRoom : new Set([...skipped.filter(({highlighted}) => !highlighted), ...below]).size
  const hasDot = count === 0 && room?.quietNews === true
  return {count, hasDot, words: count ? `, ${count} new` : hasDot ? '. There’s something new' : ''}
}

/** Ways to get around in a conversation, from its lower right corner. */
export const timelineButtonsFeature = [
  timelineButtonsFacet.of({
    id: 'next-mention',
    show: ({mentions: {length: count}}) => (count ? {text: '@', label: `Go to ${count > 1 ? `the first of ${count} messages that mention` : 'the message that mentions'} you`, count: count > 1 ? count : 0} : null),
    run: ({mentions: [first], goTo}) => goTo(first),
  }),
  timelineButtonsFacet.of({
    id: 'way-back',
    show: at => {
      if (!at.away || !at.canGoBack) return null
      const {words, ...news} = at.chat.around.here === null ? {words: ''} : newsIn(at)
      return {text: '↓ Back', label: `Back to where you were${words}`, ...news}
    },
    run: ({goBack}) => goBack(),
  }),
  timelineButtonsFacet.of({
    id: 'newest',
    show: at => {
      const {length: many} = at.skipped.filter(({highlighted}) => !highlighted)
      // There's nowhere to go then, but this is still the way to be done with them.
      if (!at.away && many) return {text: '↓', label: `Count the ${many > 1 ? `${many} messages` : 'message'} that you jumped over as read`, count: many}
      if (!at.away || at.canGoBack) return null
      const {words, ...news} = newsIn(at)
      return {text: '↓', label: `Go to the newest message${words}`, ...news}
    },
    run: ({goToNewest}) => goToNewest(),
  }),
]
