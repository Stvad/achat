import {messageActionsFacet} from '@/app/extensionPoints'
import type {ChatApi, Message} from '@/chat/api'

const applies = (message: Message, chat: ChatApi) => message.caption !== null && chat.changes.canCaption(message)

/** Changing the text that went with a file, your own transcripts included. */
export const captionsFeature = [
  messageActionsFacet.of({
    id: 'edit-caption', label: 'Edit text', applies,
    run: (message, {chat, compose}) => compose({
      label: 'Editing the text', text: message.caption!, send: text => chat.changes.setCaption(message, text),
    }),
  }),
  messageActionsFacet.of({id: 'remove-caption', label: 'Remove text', applies, run: (message, {chat}) => chat.changes.setCaption(message, null)}),
]
