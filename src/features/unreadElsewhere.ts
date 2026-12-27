import {backSignsFacet, type BackSign} from '@/app/extensionPoints'
import {unreadIn} from './unread'

/** What waits outside of the chat that's open, where the list of chats isn't in sight. */
export const unreadElsewhere: BackSign['sign'] = (roomId, chat) => {
  const unread = unreadIn(chat.rooms().filter(({id}) => id !== roomId))
  return unread > 0 ? {text: unread > 99 ? '99+' : `${unread}`, label: `${unread} unread in other chats`} : null
}

export const unreadElsewhereFeature = [
  backSignsFacet.of({id: 'unread-elsewhere', sign: unreadElsewhere}),
]
