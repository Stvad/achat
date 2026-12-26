import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message} from './api'
import type {ChatCore} from './core'

/** Why a message won't be sent, in words for the person. Null when there's nothing useful to say. */
export const reasonNotSent = ({send_state: state}: TimelineItemView): string | null => {
  if (state?.status !== 'failed' || state.recoverable) return null
  if (state.blocked?.kind === 'identity_changed') return 'Someone here has a new identity since you verified them'
  if (state.blocked?.kind === 'verify_this_device') return 'This device isn’t verified yet'
  return null
}

export const createOutbox = (core: ChatCore): ChatApi['outbox'] => {
  const {messages} = core.engine.rpc
  const target = (message: Message) => {
    const id = core.item(message)?.transaction_id
    if (!id) throw new Error('This message has been sent.')
    return {room_id: message.roomId, transaction_id: id}
  }
  return {
    canRetry: message => message.status === 'failed',
    retry: async message => { await messages.retrySend(target(message)) },
    canDrop: message => message.status !== 'sent',
    drop: async message => {
      if (!(await messages.cancelSend(target(message)))) throw new Error('Too late, it has just been sent.')
    },
  }
}
