import {backgroundFacet} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'

/** Says on the browser's tab how much is unread, counted as on the app's icon, whether or not there are notifications. */
export const showUnreadInTitle = (chat: Pick<ChatApi, 'rooms' | 'subscribe'>): (() => void) => {
  const name = document.title
  const show = () => {
    const unread = chat.rooms().reduce((total, room) => total + room.unread, 0)
    const title = unread > 0 ? `(${unread}) ${name}` : name
    if (document.title !== title) document.title = title
  }
  show()
  const stop = chat.subscribe(show)
  return () => {
    stop()
    document.title = name
  }
}

export const unreadInTitleFeature = [
  backgroundFacet.of({id: 'unread-in-title', start: showUnreadInTitle}),
]
