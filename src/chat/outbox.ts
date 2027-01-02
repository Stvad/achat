import {isNotWaiting} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message} from './api'
import {isClosed, type ChatCore} from './core'
import {alone, didFail, type OwnMessage} from './message'
import type {NewestEdits} from './newestEdits'

/** Until somebody has decided about that identity. In a closed room nothing asks them to. */
const isHeldBack = ({send_state: state}: TimelineItemView) => state?.status === 'failed' && state.blocked?.kind === 'identity_changed'

/** Why a message won't be sent, in words for the person. Null when there's nothing useful to say. */
export const reasonNotSent = (item: TimelineItemView): string | null => {
  const {send_state: state} = item
  if (isHeldBack(item)) return 'Someone here has a new identity since you verified them'
  if (state?.status !== 'failed' || state.recoverable) return null
  if (state.blocked?.kind === 'verify_this_device') return 'This device isn’t verified yet'
  // As the server says it, and as the engine does when it knows the server's limit by then.
  if (/M_TOO_LARGE|too large/i.test(state.error)) return 'It’s larger than the server takes'
  return null
}

/** The engine sends each room's messages in order, those in threads included, and one that fails for good holds up the rest.
 *  Only after one that isn't allowed there does it go on. */
const holdsUp = ({send_state: state}: TimelineItemView) => state?.status === 'failed' && !state.recoverable && !state.error?.includes('M_FORBIDDEN')
export const isPending = ({send_state: state}: TimelineItemView) => state?.status === 'sending' || (state?.status === 'failed' && state.recoverable)

/** `itemsIn` gives what a room has loaded, threads included, and `read` what one of those says. */
export const createOutbox = (core: ChatCore, {itemsIn, read, edits}: {
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  read: (roomId: string, item: TimelineItemView) => OwnMessage | null
  edits: NewestEdits
}): ChatApi['outbox'] => {
  const {messages} = core.engine.rpc
  const GONE = 'This message isn’t waiting to be sent any more.'
  /** By the id it was given for sending, never by its row: another message can be in that by now. */
  const act = async <T>(call: (target: {room_id: string; transaction_id: string}) => Promise<T>, {roomId, transactionId}: Message): Promise<T> => {
    if (transactionId === null) throw new Error(GONE)
    return call({room_id: roomId, transaction_id: transactionId}).catch((error: unknown) => {
      throw isNotWaiting(error) ? new Error(GONE) : error
    })
  }
  return {
    failed: roomId => [...itemsIn(roomId).filter(item => didFail(item) || (isHeldBack(item) && isClosed(core, roomId))).flatMap(item => {
      const own = read(roomId, item)
      return own ? [alone(own)] : []
    }), ...edits.refusedIn(roomId).map(({message, text}): Message => ({...message, linked: [], linkPreviews: [], body: text.body, status: 'failed', notSentBecause: 'The server refused it', isChanging: false}))],
    refusedText: message => edits.refusedOf(message)?.text ?? null,
    isHeldUp: roomId => {
      const items = itemsIn(roomId)
      return items.some(holdsUp) && items.some(isPending)
    },
    // Not a change: the message can say something newer by now, which people see when they edit it again.
    canRetry: message => !isClosed(core, message.roomId) && message.status === 'failed' && !edits.refusedOf(message),
    retry: async message => { await act(messages.retrySend, message) },
    canDrop: message => message.status !== 'sent',
    drop: async message => {
      const change = edits.refusedOf(message)
      if (change?.text.body === message.body) return edits.decide(change)
      if (!(await act(messages.cancelSend, message))) throw new Error('Too late, it has just been sent.')
    },
  }
}
