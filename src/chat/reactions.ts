import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Reaction} from './api'
import {eventIdOf, type ChatCore} from './core'

export const toReactions = ({reactions}: TimelineItemView, me: string): Reaction[] =>
  reactions.map(({key, senders}) => ({key, count: senders.length, mine: senders.includes(me), by: senders}))

export const createReactions = (core: ChatCore): ChatApi['reactions'] => {
  const {messages} = core.engine.rpc
  return {
    canReact: message => message.status === 'sent',
    toggle: async (message, key) => {
      await messages.react({room_id: message.roomId, event_id: eventIdOf(message), key, subscription: core.subscription(message)})
    },
    frequent: () => messages.frequentReactions({}),
  }
}
