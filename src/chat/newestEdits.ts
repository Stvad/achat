import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message, OutgoingText} from './api'
import {eventIdOf, remembered, type ChatCore} from './core'
import type {KeptChange, KeptChanges} from './keptChanges'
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
  change: KeptChange
  /** Null for one from before achat was started: what's shown of that is up to the engine. */
  apply: ((item: TimelineItemView) => TimelineItemView) | null
  /** Whether the engine has got it. */
  isHandedOver: boolean
  isAnswered: boolean
}

/** What was typed last here, until the server has it. Of several edits that wait to be sent, the engine shows only the first,
 *  and then each as it's sent. */
export const createNewestEdits = ({engine, changed, onDispose}: ChatCore, kept: KeptChanges) => {
  /** By message, in the order they're sent. */
  const waiting = new Map(Map.groupBy(kept.waiting().map((change): Edit => ({change, apply: null, isHandedOver: true, isAnswered: false})), ({change}) => change.message.eventId!))
  /** Sent, but not known here, such as one that an achat from before this kept nothing of. */
  const unknown = new Set<string>()
  const newest = (messageId: string) => waiting.get(messageId)?.findLast(({apply}) => apply)
  const end = (edit: Edit) => {
    const {eventId, roomId} = edit.change.message
    const left = waiting.get(eventId!)?.filter(other => other !== edit) ?? []
    if (left.length) waiting.set(eventId!, left)
    else waiting.delete(eventId!)
    void changed(roomId)
  }
  /** The engine would show a refused one for good, in place of what everybody else sees, and may send nothing more in its room. */
  const letGo = async (change: KeptChange) => {
    await engine.rpc.messages.cancelSend({room_id: change.message.roomId, transaction_id: change.transactionId!})
    change.transactionId = null
    if (change.isRefused) kept.keep(change)
  }
  const mayStay = (error: unknown) => console.warn('The engine may go on showing a refused edit', error)
  // In case achat ended in between.
  kept.refused().filter(({transactionId}) => transactionId !== null).forEach(change => void letGo(change).catch(mayStay))

  onDispose(engine.onEditNews(({messageId, transactionId, fate}) => {
    if (unknown.has(transactionId)) return
    const all = waiting.get(messageId) ?? []
    const known = all.find(({change}) => change.transactionId === transactionId)
    if (fate === 'sending') {
      const edit = known ?? all.find(({change, isHandedOver}) => isHandedOver && change.transactionId === null)
      if (!edit) return void unknown.add(transactionId)
      edit.change.transactionId = transactionId
      return kept.keep(edit.change)
    }
    if (!known) return
    const {change} = known
    known.isAnswered = true
    // They're sent in order, so nothing more is heard of those before it.
    const before = all.slice(0, all.indexOf(known)).filter(({isAnswered}) => !isAnswered)
    const outdated = [...before.map(edit => edit.change), kept.refusedOf(change.message)]
    if (fate === 'accepted') {
      [...outdated, change].forEach(one => one && kept.drop(one)) // sending a refused one again would undo this
      before.forEach(end)
      setTimeout(end, SHOWN_WITHIN_MS, known)
      return void changed(change.message.roomId)
    }
    // First, so that the words are somewhere at any moment. Not if there's a newer one, or no words: a file has its text again then.
    if (all.at(-1) === known && !change.isMadeHere && change.text.body) {
      outdated.forEach(one => one && kept.drop(one))
      change.isRefused = true
      kept.keep(change)
    } else kept.drop(change)
    before.forEach(end)
    void letGo(change).catch(mayStay).then(() => end(known))
  }))
  return {
    /** `isMadeHere` for words that nobody typed. They have no formatting. */
    begin: (message: Message, text: OutgoingText, isMadeHere = false) => {
      const id = eventIdOf(message)
      const change: KeptChange = {message, text, isMadeHere, transactionId: null, isRefused: false, at: Date.now()}
      const edit: Edit = {change, apply: withText(text.body, isMadeHere ? null : toOutgoing(text).formatted), isHandedOver: false, isAnswered: false}
      waiting.set(id, [...waiting.get(id) ?? [], edit])
      void changed(message.roomId)
      return {
        handedOver: () => { edit.isHandedOver = true },
        /** The engine has it for sure, also after a restart. */
        taken: () => { if (!edit.isAnswered) kept.keep(change) },
        /** To say that it will be sent. It still can be. */
        tooLong: () => {
          edit.apply = null
          void changed(message.roomId)
        },
        failed: () => end(edit),
      }
    },
    shown: (item: TimelineItemView): TimelineItemView => newest(item.event_id ?? '')?.apply!(item) ?? item,
    /** Whether others still see something else. */
    isWaiting: (messageId: string): boolean => newest(messageId)?.isAnswered === false,
  }
}
export type NewestEdits = ReturnType<typeof createNewestEdits>
