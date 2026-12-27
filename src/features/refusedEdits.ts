import {composersOf} from '@/app/context'
import {backgroundFacet} from '@/app/extensionPoints'

/** Puts the words back in the text box, where they're kept, and says there why. */
export const refusedEditsFeature = [
  backgroundFacet.of({
    id: 'refused-edits',
    start: chat => chat.changes.onRefused(({message, text}) => {
      if (!text.body) return // taking a file's text away leaves no words, and it's there again
      const {roomId, threadId} = message
      const composers = threadId === null ? composersOf(chat) : composersOf(chat).in(threadId)
      // Its own text is none, so the words count as typed, and starting something else keeps them.
      composers.restore(roomId, text, {id: message.attachment ? 'edit-caption' : 'edit', message, label: 'The server refused this change', text: ''})
    }),
  }),
]
