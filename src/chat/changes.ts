import type {ChatApi, Message, OutgoingText} from './api'
import {eventIdOf, type ChatCore} from './core'
import {losesFormatting} from './formatting'
import {toOutgoing} from '../../shared/markdown'

export const createChanges = ({engine, item}: ChatCore): ChatApi['changes'] => {
  const {messages, timeline} = engine.rpc
  const toldEveryone = async (message: Message): Promise<boolean> => {
    const {source} = await timeline.eventSource({room_id: message.roomId, event_id: eventIdOf(message), include_original: false})
    const {content} = JSON.parse(source) as {content?: {'m.mentions'?: {room?: unknown} | null} | null}
    return content?.['m.mentions']?.room === true
  }
  /** The engine tells whoever the original didn't mention. So what an edit before this one said would be told again. */
  const toEdit = async (message: Message, text: OutgoingText) => {
    const outgoing = toOutgoing(text)
    if (!outgoing.mentions_room) return outgoing
    const now = item(message)?.content
    const before = now && ('caption' in now ? now.caption : 'body' in now ? now.body : null)
    const isNew = !toOutgoing({body: before ?? ''}).mentions_room
    return {...outgoing, mentions_room: isNew || await toldEveryone(message).catch(() => false)}
  }
  return {
    canEdit: message => message.mine && message.kind === 'm.text' && message.status === 'sent',
    losesFormatting,
    edit: async (message, text) => {
      await messages.edit({room_id: message.roomId, event_id: eventIdOf(message), ...await toEdit(message, text)})
    },
    canCaption: message => message.mine && !!message.attachment && message.kind !== 'm.sticker' && message.status === 'sent',
    setCaption: async (message, text) => {
      await messages.edit({room_id: message.roomId, event_id: eventIdOf(message), ...await toEdit(message, text ?? {body: ''}), media_caption: true})
    },
    addCaption: async (message, {body, mentions}) => {
      const now = item(message)?.content
      if (!now || !('caption' in now) || now.caption !== null) return false
      await messages.edit({room_id: message.roomId, event_id: eventIdOf(message), body, media_caption: true, ...(mentions && {mentions: mentions.map(({userId}) => userId)})})
      return true
    },
    canDelete: message => message.mine && message.status === 'sent' && message.kind !== 'deleted',
    delete: async message => {
      await messages.redact({room_id: message.roomId, event_id: eventIdOf(message)})
    },
  }
}
