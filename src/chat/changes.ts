import type {ChatApi} from './api'
import {eventIdOf, type ChatCore} from './core'
import {losesFormatting} from './formatting'
import {toOutgoing} from '../../shared/markdown'

export const createChanges = ({engine, item}: ChatCore): ChatApi['changes'] => {
  const {messages} = engine.rpc
  return {
    canEdit: message => message.mine && message.kind === 'm.text' && message.status === 'sent',
    losesFormatting,
    edit: async (message, text) => {
      await messages.edit({room_id: message.roomId, event_id: eventIdOf(message), ...toOutgoing(text)})
    },
    canCaption: message => message.mine && !!message.attachment && message.kind !== 'm.sticker' && message.status === 'sent',
    setCaption: async (message, text) => {
      await messages.edit({room_id: message.roomId, event_id: eventIdOf(message), ...toOutgoing(text ?? {body: ''}), media_caption: true})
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
