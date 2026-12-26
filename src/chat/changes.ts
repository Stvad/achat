import type {ChatApi} from './api'
import {eventIdOf, type ChatCore} from './core'

export const createChanges = ({engine}: ChatCore): ChatApi['changes'] => {
  const {messages} = engine.rpc
  return {
    canEdit: message => message.mine && message.kind === 'm.text' && message.status === 'sent',
    edit: async (message, {body}) => {
      await messages.edit({room_id: message.roomId, event_id: eventIdOf(message), body})
    },
    canCaption: message => message.mine && !!message.attachment && message.kind !== 'm.sticker' && message.status === 'sent',
    setCaption: async (message, text) => {
      await messages.edit({room_id: message.roomId, event_id: eventIdOf(message), body: text?.body ?? '', media_caption: true})
    },
    canDelete: message => message.mine && message.status === 'sent',
    delete: async message => {
      await messages.redact({room_id: message.roomId, event_id: eventIdOf(message)})
    },
  }
}
