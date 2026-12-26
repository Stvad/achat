// What somebody asks for in a voice message. Its sender's app writes down the words and adds them with an
// edit, which is otherwise never a request.
import type {Desk} from './desk'
import {fields, type Fields, type MatrixEvent} from './matrix'
import {isVoice, textOf} from './request'

/** Words that come later are for an old message that somebody goes back to, and not meant as a request. */
const SOON = 15 * 60 * 1000

/** The voice message with the words that `edit` adds, as if it had been typed when they came. Null unless
 *  they're the first ones, soon after it was sent, and by the same person. */
export const withFirstWords = async ({matrix}: Desk, edit: MatrixEvent): Promise<MatrixEvent | null> => {
  const {rel_type: relation, event_id: id} = fields(edit.content['m.relates_to'])
  if (edit.type !== 'm.room.message' || relation !== 'm.replace' || typeof id !== 'string') return null
  const voice = await matrix.event(id)
  if (!voice || voice.sender !== edit.sender || !isVoice(voice) || textOf(voice.original) || edit.sentAt - voice.sentAt > SOON) return null
  // Its place stays: an edit can't move a message to another thread.
  const content: Fields = {...fields(edit.content['m.new_content']), 'm.relates_to': voice.original['m.relates_to']}
  if (content.msgtype !== 'm.audio' || !textOf(content) || await matrix.firstEdit(id, edit.sender) !== edit.id) return null
  return {...voice, content, sentAt: edit.sentAt}
}
