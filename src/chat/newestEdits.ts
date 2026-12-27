import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message, OutgoingText} from './api'
import {eventIdOf, remembered, type ChatCore} from './core'
import type {RefusedChanges} from './refusedChanges'
import {toOutgoing} from '../../shared/markdown'

/** What someone can change about it. Undefined if there's nothing, as in a deleted message. */
export const textOf = ({content}: TimelineItemView): string | null | undefined =>
  'caption' in content ? content.caption || null : 'body' in content ? content.body || null : undefined

const withText = (body: string, html: string | null) => remembered((item: TimelineItemView): TimelineItemView => {
  if (textOf(item) === undefined) return item
  const now = 'caption' in item.content ? {caption: body || null} : {body, jumbo: null}
  return {...item, content: {...item.content, ...now, html, edited: true} as TimelineItemView['content']}
})

/** The engine shows an edit a moment after the server has it. */
const SHOWN_WITHIN_MS = 1000

interface Edit {
  apply: (item: TimelineItemView) => TimelineItemView
  /** False once it takes too long to say that it will be sent. It still can be. */
  isShown: boolean
  /** Whether the engine has got it. */
  isHandedOver: boolean
  /** The engine's name for it, from when it's first sent. */
  transactionId: string | null
  isAnswered: boolean
  keep: () => void
}

/** What was typed last here, until the server has it. Of several edits that wait to be sent, the engine shows only the first,
 *  and then each as it's sent. */
export const createNewestEdits = ({engine, changed, onDispose}: ChatCore, refused: Pick<RefusedChanges, 'keep' | 'forget'>) => {
  /** By message, in the order they were typed. */
  const waiting = new Map<string, Edit[]>()
  /** Sent, but not typed since achat was started. If one is refused, its words are only in the engine, so they stay there. */
  const fromBefore = new Set<string>()
  const newest = (messageId: string) => waiting.get(messageId)?.findLast(({isShown}) => isShown)
  const end = (roomId: string, messageId: string, edit: Edit) => {
    const left = waiting.get(messageId)?.filter(other => other !== edit) ?? []
    if (left.length) waiting.set(messageId, left)
    else waiting.delete(messageId)
    void changed(roomId)
  }
  onDispose(engine.onEditNews(({roomId, messageId, transactionId, fate}) => {
    if (fromBefore.has(transactionId)) return
    const all = waiting.get(messageId) ?? []
    let edit = all.find(edit => edit.transactionId === transactionId)
    if (fate === 'sending') {
      edit ??= all.find(edit => edit.isHandedOver && edit.transactionId === null)
      if (edit) edit.transactionId = transactionId
      else fromBefore.add(transactionId)
      return
    }
    if (!edit) return
    edit.isAnswered = true
    if (fate === 'accepted') {
      refused.forget(messageId) // sending that again would undo this
      setTimeout(end, SHOWN_WITHIN_MS, roomId, messageId, edit)
      return void changed(roomId)
    }
    // First, so that the words are somewhere at any moment.
    if (all.at(-1) === edit) edit.keep()
    // Or the engine shows it for good, in place of what everybody else sees, and may send nothing more in this room.
    engine.rpc.messages.cancelSend({room_id: roomId, transaction_id: transactionId})
      .catch(error => console.warn('The engine may go on showing a refused edit', error)).then(() => end(roomId, messageId, edit))
  }))
  return {
    /** `isMadeHere` for words that nobody typed, such as a transcript. They have no formatting, and can be made again. */
    begin: (message: Message, text: OutgoingText, isMadeHere = false) => {
      const id = eventIdOf(message)
      const edit: Edit = {
        apply: withText(text.body, isMadeHere ? null : toOutgoing(text).formatted), isShown: true, isHandedOver: false, transactionId: null, isAnswered: false,
        keep: () => { if (!isMadeHere) refused.keep(message, text) },
      }
      waiting.set(id, [...waiting.get(id) ?? [], edit])
      void changed(message.roomId)
      return {
        handedOver: () => { edit.isHandedOver = true },
        tooLong: () => {
          edit.isShown = false
          void changed(message.roomId)
        },
        failed: () => end(message.roomId, id, edit),
      }
    },
    shown: (item: TimelineItemView): TimelineItemView => newest(item.event_id ?? '')?.apply(item) ?? item,
    /** Whether others still see something else. */
    isWaiting: (messageId: string): boolean => newest(messageId)?.isAnswered === false,
  }
}
export type NewestEdits = ReturnType<typeof createNewestEdits>
