import {messageActionsFacet} from '@/app/extensionPoints'

export const messageActionsFeature = [
  messageActionsFacet.of({
    id: 'copy', label: 'Copy text', applies: message => message.kind === 'm.text',
    run: message => navigator.clipboard.writeText(message.body),
  }),
  messageActionsFacet.of({
    id: 'edit', label: 'Edit', applies: (message, chat) => chat.changes.canEdit(message),
    run: (message, {chat, compose}) => compose({
      id: 'edit', label: 'Editing your message', text: message.body, send: text => chat.changes.edit(message, text),
    }),
  }),
  messageActionsFacet.of({
    id: 'delete', label: 'Delete for everyone', destructive: true, applies: (message, chat) => chat.changes.canDelete(message),
    run: async (message, {chat}) => {
      if (confirm('Delete this message for everyone?')) await chat.changes.delete(message)
    },
  }),
]
