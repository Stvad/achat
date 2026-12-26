import type {ChatApi, Message, OutgoingText} from './api'
import {eventIdOf, type ChatCore} from './core'

export const createChanges = ({engine, item}: ChatCore): ChatApi['changes'] => {
  const {messages} = engine.rpc
  const setCaption = async (message: Message, text: OutgoingText | null) => {
    await messages.edit({room_id: message.roomId, event_id: eventIdOf(message), body: text?.body ?? '', media_caption: true})
  }
  return {
    canEdit: message => message.mine && message.kind === 'm.text' && message.status === 'sent',
    edit: async (message, {body}) => {
      await messages.edit({room_id: message.roomId, event_id: eventIdOf(message), body})
    },
    canCaption: message => message.mine && !!message.attachment && message.kind !== 'm.sticker' && message.status === 'sent',
    setCaption,
    addCaption: async (message, text) => {
      const now = item(message)?.content
      if (!now || !('caption' in now) || now.caption !== null) return false
      await setCaption(message, text)
      return true
    },
    canDelete: message => message.mine && message.status === 'sent',
    delete: async message => {
      await messages.redact({room_id: message.roomId, event_id: eventIdOf(message)})
    },
  }
}
