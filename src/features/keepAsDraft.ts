import type {Composers} from '@/app/context'
import type {ChatApi, Message} from '@/chat/api'
import {hide} from './keptFile'
import {isMarked} from './media/covered'
import {stagingOf} from './media/staging'
import {mentionsOf} from './text/Formatted'

/** Words and files. A place, a poll or a sticker has no draft. */
export const canKeepAsDraft = ({kind, attachment}: Message): boolean => kind === 'm.text' || (!!attachment && kind !== 'm.sticker')

/** Puts what a message of this person's says back where they write in that room: its words into the text box, its file to those
 *  that wait there. Not into the box of its thread: the new room has no such thread, so it would never go along. Resolves once it's there. `kept` does once it wouldn't be lost if achat closed. A voice message is a file then. */
export const keepAsDraft = async (chat: ChatApi, composers: Composers, message: Message): Promise<{kept: Promise<void>}> => {
  const {roomId, body, attachment, caption, content: {html}} = message
  const mentions = typeof html === 'string' ? mentionsOf(html) : []
  if (!attachment) {
    composers.restore(roomId, {body, mentions}, null)
    return {kept: Promise.resolve()}
  }
  const blob = await chat.media(message)
  const file = new File([blob], attachment.filename, {type: attachment.mime ?? blob.type})
  return {kept: stagingOf(chat).add(roomId, [isMarked(message) ? hide(file) : file], caption ? {body: caption, mentions} : undefined)}
}
