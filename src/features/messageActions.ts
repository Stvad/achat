import {messageActionsFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {mentionsOf} from './text/Formatted'

const WRITTEN = ['m.text', 'm.notice', 'm.emote', 'm.location']
const textOf = ({kind, body, caption}: Message) => caption ?? (WRITTEN.includes(kind) ? body : '')

export const messageActionsFeature = [
  messageActionsFacet.of({
    id: 'copy', label: 'Copy text', applies: message => textOf(message) !== '',
    run: message => navigator.clipboard.writeText(textOf(message)),
  }),
  messageActionsFacet.of({
    id: 'edit', label: 'Edit', applies: (message, chat) => chat.changes.canEdit(message),
    run: (message, {chat, compose}) => {
      if (chat.changes.losesFormatting(message) && !confirm('achat can’t keep all of this message’s formatting. Words hidden as a spoiler would show. Edit it anyway?')) return
      compose({
        label: 'Editing your message', text: message.body,
        mentions: typeof message.content.html === 'string' ? mentionsOf(message.content.html) : [],
        send: text => chat.changes.edit(message, text),
      })
    },
  }),
  messageActionsFacet.of({
    id: 'delete', label: 'Delete for everyone', destructive: true, applies: (message, chat) => chat.changes.canDelete(message),
    run: async (message, {chat}) => {
      if (confirm('Delete this message for everyone?')) await chat.changes.delete(message)
    },
  }),
]
