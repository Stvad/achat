import {composersOf} from '@/app/context'
import {backgroundFacet} from '@/app/extensionPoints'

/** Puts the words back in the text box, where they're kept, and says there why. */
export const refusedEditsFeature = [
  backgroundFacet.of({
    id: 'refused-edits',
    start: chat => chat.changes.onRefused(({message, text, isCaption}) => {
      if (!text.body) return // taking a file's text away leaves no words, and it's there again
      const {roomId, threadId} = message
      const composers = threadId === null ? composersOf(chat) : composersOf(chat).in(threadId)
      composers.restore(roomId, text, {id: isCaption ? 'edit-caption' : 'edit', message, label: 'The server refused this change', text: text.body, mentions: text.mentions})
    }),
  }),
]
