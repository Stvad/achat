import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message} from './api'
import type {ChatCore} from './core'
import {didFail, type OwnMessage} from './message'
import type {NewestEdits} from './newestEdits'

/** Why a message won't be sent, in words for the person. Null when there's nothing useful to say. */
export const reasonNotSent = ({send_state: state}: TimelineItemView): string | null => {
  if (state?.status !== 'failed' || state.recoverable) return null
  if (state.blocked?.kind === 'identity_changed') return 'Someone here has a new identity since you verified them'
  if (state.blocked?.kind === 'verify_this_device') return 'This device isn’t verified yet'
  // As the server says it, and as the engine does when it knows the server's limit by then.
  if (/M_TOO_LARGE|too large/i.test(state.error)) return 'It’s larger than the server takes'
  return null
}

/** The engine sends each room's messages in order, those in threads included, and one that fails for good holds up the rest.
 *  Only after one that isn't allowed there does it go on. */
const holdsUp = ({send_state: state}: TimelineItemView) => state?.status === 'failed' && !state.recoverable && !state.error?.includes('M_FORBIDDEN')
const isPending = ({send_state: state}: TimelineItemView) => state?.status === 'sending' || (state?.status === 'failed' && state.recoverable)

/** `itemsIn` gives what a room has loaded, threads included, and `read` what one of those says. */
export const createOutbox = (core: ChatCore, {itemsIn, read, edits, changes}: {
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  read: (roomId: string, item: TimelineItemView) => OwnMessage | null
  edits: NewestEdits
  changes: Pick<ChatApi['changes'], 'edit' | 'setCaption'>
}): ChatApi['outbox'] => {
  const {messages} = core.engine.rpc
  const target = (message: Message) => {
    const id = core.item(message)?.transaction_id
    if (!id) throw new Error('This message has been sent.')
    return {room_id: message.roomId, transaction_id: id}
  }
  return {
    failed: roomId => [...itemsIn(roomId).filter(didFail).flatMap(item => {
      const own = read(roomId, item)
      return own ? [{...own, replyTo: null, thread: null, seenBy: [], isChanging: false}] : []
    }), ...edits.refusedIn(roomId).map(({message, text}): Message => ({...message, body: text.body, status: 'failed', notSentBecause: 'The server refused it', isChanging: false}))],
    refusedText: message => edits.refusedOf(message)?.text ?? null,
    isHeldUp: roomId => {
      const items = itemsIn(roomId)
      return items.some(holdsUp) && items.some(isPending)
    },
    canRetry: message => {
      const change = edits.refusedOf(message)
      return change ? edits.isUpToDate(change) : message.status === 'failed'
    },
    retry: async message => {
      const change = edits.refusedOf(message)
      if (!change) return void await messages.retrySend(target(message))
      if (!edits.isUpToDate(change)) throw new Error('The message says something else by now.')
      await changes[message.attachment ? 'setCaption' : 'edit'](message, change.text)
      edits.drop(change)
    },
    canDrop: message => message.status !== 'sent',
    drop: async message => {
      const change = edits.refusedOf(message)
      if (change) return edits.drop(change)
      if (!(await messages.cancelSend(target(message)))) throw new Error('Too late, it has just been sent.')
    },
  }
}
