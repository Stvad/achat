import {messageActionsFacet} from '@/app/extensionPoints'

/** Changing the text that went with a file, your own transcripts included. */
export const captionsFeature = [
  messageActionsFacet.of({
    id: 'edit-caption', label: 'Edit text', applies: (message, chat) => message.caption !== null && chat.changes.canCaption(message),
    run: (message, {chat, compose}) => compose({
      label: 'Editing the text', text: message.caption!, send: text => chat.changes.setCaption(message, text),
    }),
  }),
  messageActionsFacet.of({
    id: 'remove-caption', label: 'Remove text', applies: (message, chat) => message.caption !== null && chat.changes.canCaption(message),
    run: (message, {chat}) => chat.changes.setCaption(message, null),
  }),
]
