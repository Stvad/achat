import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import {eventIdOf, remembered, type ChatCore} from './core'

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
  /** The server has it. */
  isThrough: boolean
}

/** What was typed last here, until the server has it. Of several edits that wait to be sent, the engine shows only the first,
 *  and then each as it's sent. */
export const createNewestEdits = ({engine, changed, onDispose}: ChatCore) => {
  /** By message, in the order they're sent. */
  const waiting = new Map<string, Edit[]>()
  const end = (roomId: string, messageId: string, edit: Edit) => {
    const left = waiting.get(messageId)?.filter(other => other !== edit) ?? []
    if (left.length) waiting.set(messageId, left)
    else waiting.delete(messageId)
    void changed(roomId)
  }
  onDispose(engine.onEditAnswered(({roomId, messageId, accepted}) => {
    const edit = waiting.get(messageId)?.find(({isThrough}) => !isThrough)
    if (!edit) return // from before achat was started
    edit.isThrough = accepted
    if (accepted) setTimeout(end, SHOWN_WITHIN_MS, roomId, messageId, edit)
    else end(roomId, messageId, edit)
  }))
  return {
    /** Returns what to call if the engine doesn't take it. */
    begin: (message: Message, {body, formatted}: {body: string; formatted: string | null}): (() => void) => {
      const id = eventIdOf(message)
      const edit = {apply: withText(body, formatted), isThrough: false}
      waiting.set(id, [...waiting.get(id) ?? [], edit])
      void changed(message.roomId)
      return () => end(message.roomId, id, edit)
    },
    shown: (item: TimelineItemView): TimelineItemView => waiting.get(item.event_id ?? '')?.at(-1)!.apply(item) ?? item,
  }
}
export type NewestEdits = ReturnType<typeof createNewestEdits>
