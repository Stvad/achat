import {messageActionsFacet} from '@/app/extensionPoints'

export const unsentFeature = [
  messageActionsFacet.of({
    id: 'retry', label: 'Try again', applies: (message, chat) => chat.outbox.canRetry(message) && chat.identities.mayWrite(message.roomId),
    run: (message, {chat}) => chat.outbox.retry(message),
  }),
  messageActionsFacet.of({
    id: 'drop', label: 'Don’t send', destructive: true, applies: (message, chat) => chat.outbox.canDrop(message),
    run: (message, {chat}) => chat.outbox.drop(message),
  }),
]
