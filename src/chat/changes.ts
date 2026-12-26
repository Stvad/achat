import type {ChatApi} from './api'
import {eventIdOf, type ChatCore} from './core'

export const createChanges = ({engine}: ChatCore): ChatApi['changes'] => {
  const {messages} = engine.rpc
  return {
    canEdit: message => message.mine && message.kind === 'm.text' && message.status === 'sent',
    edit: async (message, {body}) => {
      await messages.edit({room_id: message.roomId, event_id: eventIdOf(message), body})
    },
    canDelete: message => message.mine && message.status === 'sent',
    delete: async message => {
      await messages.redact({room_id: message.roomId, event_id: eventIdOf(message)})
    },
  }
}
