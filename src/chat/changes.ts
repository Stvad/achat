import type {ChatApi} from './api'
import {eventIdOf, type ChatCore} from './core'
import {losesFormatting} from './formatting'
import {toOutgoing} from './markdown'

export const createChanges = ({engine}: ChatCore): ChatApi['changes'] => {
  const {messages} = engine.rpc
  return {
    canEdit: message => message.mine && message.kind === 'm.text' && message.status === 'sent',
    losesFormatting,
    edit: async (message, text) => {
      await messages.edit({room_id: message.roomId, event_id: eventIdOf(message), ...toOutgoing(text)})
    },
    canDelete: message => message.mine && message.status === 'sent',
    delete: async message => {
      await messages.redact({room_id: message.roomId, event_id: eventIdOf(message)})
    },
  }
}
