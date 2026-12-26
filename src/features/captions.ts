import {composerModesFacet, messageActionsFacet} from '@/app/extensionPoints'
import type {ChatApi, Message} from '@/chat/api'
import {rewrite} from './messageActions'

const applies = (message: Message, chat: ChatApi) => message.caption !== null && chat.changes.canCaption(message)

/** Changing the text that went with a file, your own transcripts included. */
export const captionsFeature = [
  messageActionsFacet.of({
    id: 'edit-caption', label: 'Edit text', applies,
    run: (message, app) => rewrite('edit-caption', message, 'Editing the text', app),
  }),
  composerModesFacet.of({id: 'edit-caption', send: (text, message, chat) => chat.changes.setCaption(message, text)}),
  messageActionsFacet.of({id: 'remove-caption', label: 'Remove text', destructive: true, applies, run: (message, {chat}) => chat.changes.setCaption(message, null)}),
]
