import {useEffect} from 'react'
import {useChat, useSheets} from '@/app/context'
import {actionsFacet, composerModesFacet, overlaysFacet, type Place, type Subjects} from '@/app/extensionPoints'
import {routeNow} from '@/app/route'
import {plainName} from '@/app/TrustSign'
import type {ChatApi, Message} from '@/chat/api'
import {mentionsOf} from './text/Formatted'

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
/** Asks before a message goes into the text box if that would lose something. `question` is what to do anyway. */
export const mayGoInBox = (message: Message, chat: ChatApi, question: string) =>
  !chat.changes.losesFormatting(message, mentionedIn(message)) || confirm(`achat can’t keep all of this message’s formatting. Words hidden as a spoiler would show. ${question}`)

/** Puts what a message says in the text box, to change it. Asks first if that would lose something. */
export const rewrite = ({id, label}: Editing, {message, chat, compose}: Pick<Place<'message'>, 'message' | 'chat' | 'compose'>) => {
  if (!mayGoInBox(message, chat, 'Edit it anyway?')) return
  compose({id, message, label, text: textOf(message), mentions: mentionedIn(message)})
}

const editingOf = (message: Message, chat: ChatApi) => (chat.changes.canEdit(message) ? EDIT : message.caption !== null && chat.changes.canCaption(message) ? EDIT_CAPTION : null)
/** Null while it's still being sent, rather than the one before it. */
const lastWritten = ({chat, roomId}: Subjects['writing']) => {
  const message = chat.messages(roomId).findLast(each => each.mine && textOf(each) !== '')
  const editing = message && editingOf(message, chat)
  return editing ? {message, editing} : null
}

/** They can't be seen, and could turn round the rest of the question or push it out of sight. */
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu
const LONGEST_NAME = 60
/** No id should have one of these, but it's up to somebody else's server. As its code, or two ids could look the same. */
const ODD_IN_ID = /[\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu
const plainId = (id: string) => id.replace(ODD_IN_ID, sign => `[U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`)
/** Always with the whole id, because anyone can take any name, also one that has the id of somebody else in it. */
const whoWrote = ({senderName, senderId}: Message) => {
  const name = senderName.endsWith(`(${senderId})`) ? senderName.slice(0, -senderId.length - 2) : senderName
  if (name === senderId) return plainId(senderId)
  const letters = [...plainName(name.replace(INVISIBLE, ''))]
  return `${letters.slice(0, LONGEST_NAME).join('')}${letters.length > LONGEST_NAME ? '…' : ''} (${plainId(senderId)})`
}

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
      rewrite(editing, {...at, message})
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
      if (confirm(message.mine ? 'Delete this message for everyone?' : `Delete the message from ${whoWrote(message)} for everyone?`)) await chat.changes.delete(message)
    },
  }),
  overlaysFacet.of({id: 'refused-deletion', Component: RefusedDeletion}),
]
