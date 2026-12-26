import {backgroundFacet} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'

/** A message in the conversation that's open counts as unread for a moment. The tab mustn't blink for that. */
const LASTS_MS = 2000

/** Says on the browser's tab how much is unread, counted as on the app's icon, whether or not there are notifications. */
export const showUnreadInTitle = (chat: Pick<ChatApi, 'rooms' | 'subscribe'>): (() => void) => {
  const name = document.title
  let shown = 0
  let more: ReturnType<typeof setTimeout> | undefined
  const count = () => chat.rooms().reduce((total, room) => total + room.unread, 0)
  const show = () => {
    shown = count()
    document.title = shown > 0 ? `(${shown}) ${name}` : name
  }
  const stopWaiting = () => {
    clearTimeout(more)
    more = undefined
  }
  const follow = () => {
    const unread = count()
    if (unread > shown && !document.hidden) { // nothing is read right away in a tab that nobody looks at
      more ??= setTimeout(() => {
        more = undefined
        show()
      }, LASTS_MS)
      return
    }
    stopWaiting()
    if (unread !== shown) show()
  }
  show()
  const stop = chat.subscribe(follow)
  return () => {
    stop()
    stopWaiting()
    document.title = name
  }
}

export const unreadInTitleFeature = [
  backgroundFacet.of({id: 'unread-in-title', start: showUnreadInTitle}),
]
