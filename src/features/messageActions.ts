import {useEffect} from 'react'
import {ask} from '@/app/ask'
import {useChat, useSheets} from '@/app/context'
import {actionsFacet, composerModesFacet, overlaysFacet, type Place, type Subjects} from '@/app/extensionPoints'
import {routeNow} from '@/app/route'
import type {ChatApi, Message} from '@/chat/api'
import {inWords} from '@/chat/words'
import {mentionsOf} from './text/Formatted'
import {plainly, whom} from './whom'

const WRITTEN = ['m.text', 'm.notice', 'm.emote']
/** Whether it's words and nothing else, rather than a file with some. */
export const isText = ({kind, body}: Message) => WRITTEN.includes(kind) && body !== ''
const textOf = (message: Message) => message.caption ?? (isText(message) ? message.body : '')

interface Editing {
  /** The `composerModesFacet` contribution that sends it. */
  id: string
  label: string
}
export const EDIT: Editing = {id: 'edit', label: 'Editing your message'}
export const EDIT_CAPTION: Editing = {id: 'edit-caption', label: 'Editing the text'}

/** The people its sender named, to keep them in the text box. */
export const mentionedIn = ({content: {html}}: Message) => (typeof html === 'string' ? mentionsOf(html) : [])
/** Asks before a message goes into the text box if that would lose something: whether to `Edit` it all the same, for example. At once if
 *  there's nothing to ask, and then it's no promise. */
export const mayGoInBox = (message: Message, chat: ChatApi, does: 'Edit' | 'Forward'): boolean | Promise<boolean> =>
  !chat.changes.losesFormatting(message, mentionedIn(message)) || ask({title: `${does} this message without some of its formatting?`, about: ['achat can’t keep all of it in the text box. If words are hidden as a spoiler, everyone sees them then.'], yes: `${does} anyway`})

/** Puts what a message says in the text box, to change it. Asks first if that would lose something. */
export const rewrite = ({id, label}: Editing, {message, chat, compose}: Pick<Place<'message'>, 'message' | 'chat' | 'compose'>): void | Promise<void> => {
  const begin = () => compose({id, message, label, text: textOf(message), mentions: mentionedIn(message)})
  const may = mayGoInBox(message, chat, 'Edit')
  if (may === true) return begin()
  return Promise.resolve(may).then(yes => { if (yes) begin() })
}

const editingOf = (message: Message, chat: ChatApi) => (chat.changes.canEdit(message) ? EDIT : message.caption !== null && chat.changes.canCaption(message) ? EDIT_CAPTION : null)
/** Null while it's still being sent, rather than the one before it. */
const lastWritten = ({chat, roomId}: Subjects['writing']) => {
  const message = chat.messages(roomId).findLast(each => each.mine && textOf(each) !== '')
  const editing = message && editingOf(message, chat)
  return editing ? {message, editing} : null
}

/** With keys there's no menu that says which one it is. */
const MOST_OF_MESSAGE = 100

/** The menu that it was deleted from is long closed. */
const RefusedDeletion = () => {
  const [chat, sheets] = [useChat(), useSheets()]
  useEffect(() => chat.changes.onDeleteRefused(({roomId}) => {
    const which = routeNow().roomId === roomId ? 'the message' : `a message in “${chat.room(roomId)?.name ?? 'another chat'}”`
    sheets.failed(new Error(`The server wouldn’t delete ${which}, so everyone can still see it.`))
  }), [chat, sheets])
  return null
}

export const messageActionsFeature = [
  actionsFacet.of({
    about: 'writing', id: 'edit-last', label: 'Edit your last message', listedAs: 'Edit your last message, while the text box is empty', keys: 'Mod+ArrowUp',
    applies: at => at.writing.text === '' && at.writing.mode === null && lastWritten(at) !== null,
    run: at => {
      const {message, editing} = lastWritten(at)!
      return rewrite(editing, {...at, message})
    },
  }),
  actionsFacet.of({
    about: 'message', id: 'copy', after: 'edit', label: 'Copy text', keys: 'Mod+C', applies: ({message}) => textOf(message) !== '',
    run: ({message}) => navigator.clipboard.writeText(textOf(message)),
  }),
  actionsFacet.of({
    about: 'message', id: 'edit', after: 'reply-in-thread', label: 'Edit', keys: 'e', applies: ({message, chat}) => chat.changes.canEdit(message),
    run: at => rewrite(EDIT, at),
  }),
  composerModesFacet.of({id: 'edit', send: (text, message, chat) => chat.changes.edit(message, text)}),
  actionsFacet.of({
    about: 'message', id: 'delete', label: 'Delete for everyone', destructive: true, keys: 'Delete', applies: ({message, chat}) => chat.changes.canDelete(message),
    run: async ({message, chat}) => {
      const author = message.mine ? null : whom({name: message.senderName, id: message.senderId})
      const question = {title: author ? `Delete the message from ${author.name} for everyone?` : 'Delete this message for everyone?', id: author?.id, about: [`“${plainly(inWords(message), MOST_OF_MESSAGE)}”`]}
      /** Somebody else can have deleted it meanwhile. */
      const now = () => chat.messages(message.roomId).find(({id}) => id === message.id) ?? message
      if (await ask(() => (chat.changes.canDelete(now()) ? {...question, yes: 'Delete for everyone', isForGood: true} : null))) await chat.changes.delete(message)
    },
  }),
  overlaysFacet.of({id: 'refused-deletion', Component: RefusedDeletion}),
]
