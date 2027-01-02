import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi} from './api'
import {fields, type ChatCore} from './core'
import {alone, toMessage, type OwnMessage} from './message'
import {fileIn, fileOf} from './shared'
import {trustIssueIn, UNCHECKED} from './trust'
import {within} from './until'

const ANSWERED_WITHIN_MS = 30_000

/** `shown` is how a message is on the screen, if a list that's open has it. */
export const createOneMessage = (core: Pick<ChatCore, 'engine' | 'rooms' | 'userId'>, shown: (roomId: string, eventId: string) => OwnMessage | null): ChatApi['oneMessage'] => {
  const {timeline} = core.engine.rpc
  /** What a message says comes without how far that can be trusted, and that comes with the message as it was sent first. So it says nothing of an edit, nor if the
   *  server has answered with something else the second time. */
  const isOf = (source: string, item: TimelineItemView, {kind, body, content: shownContent}: OwnMessage): boolean => {
    const {sender, content} = fields(JSON.parse(source))
    const its = fields(content)
    return sender === item.sender && (kind === 'm.file' ? fileIn(its) !== null && fileIn(its) === fileOf(shownContent.source) : its.body === body)
  }
  return async (roomId, eventId) => {
    const here = shown(roomId, eventId)
    if (here) return alone(here)
    const [[item], found] = await within(ANSWERED_WITHIN_MS, Promise.all([
      timeline.eventItems({room_id: roomId, event_ids: [eventId]}), timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false}),
    ]), 'The server doesn’t answer.')
    const message = item?.event_id === eventId ? toMessage(item, roomId, core.userId) : null
    if (!message) throw new Error('That message isn’t there any more.')
    const isPlain = core.rooms().find(({room_id}) => room_id === roomId)?.encrypted === false
    return alone({...message, trustIssue: isPlain || isOf(found.source, item, message) ? trustIssueIn(core, roomId, found) : UNCHECKED})
  }
}
