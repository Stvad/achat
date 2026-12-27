import {composerModesFacet, messageActionsFacet, type MessageAction} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {mentionsOf} from './text/Formatted'

const WRITTEN = ['m.text', 'm.notice', 'm.emote']
const textOf = ({kind, body, caption}: Message) => caption ?? (WRITTEN.includes(kind) ? body : '')

/** Puts what a message says in the text box, to change it. `id` is the `composerModesFacet` contribution that sends it. Asks first if that would lose something. */
export const rewrite = (id: string, message: Message, label: string, {chat, compose}: Parameters<MessageAction['run']>[1]) => {
  const mentions = typeof message.content.html === 'string' ? mentionsOf(message.content.html) : []
  if (chat.changes.losesFormatting(message, mentions) && !confirm('achat can’t keep all of this message’s formatting. Words hidden as a spoiler would show. Edit it anyway?')) return
  compose({id, message, label, text: textOf(message), mentions})
}

export const messageActionsFeature = [
  messageActionsFacet.of({
    id: 'copy', label: 'Copy text', applies: message => textOf(message) !== '',
    run: message => navigator.clipboard.writeText(textOf(message)),
  }),
  messageActionsFacet.of({
    id: 'edit', label: 'Edit', applies: (message, chat) => chat.changes.canEdit(message),
    run: (message, app) => rewrite('edit', message, 'Editing your message', app),
  }),
  composerModesFacet.of({id: 'edit', send: (text, message, chat) => chat.changes.edit(message, text)}),
  messageActionsFacet.of({
    id: 'delete', label: 'Delete for everyone', destructive: true, applies: (message, chat) => chat.changes.canDelete(message),
    run: async (message, {chat}) => {
      if (confirm('Delete this message for everyone?')) await chat.changes.delete(message)
    },
  }),
]
