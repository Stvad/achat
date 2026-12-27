import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message, OutgoingText} from './api'
import {eventIdOf, type ChatCore} from './core'
import {toOutgoing} from '../../shared/markdown'

interface Edit {
  text: string | null
  html: string | null
  /** What the message said before, one edit after the other. */
  earlier: ReadonlySet<string | null>
  before: Edit | undefined
  /** The engine knows better by now. */
  isOver: boolean
  failed: boolean
  shown: WeakMap<TimelineItemView, TimelineItemView>
}

/** What someone can change about it. Undefined if there's nothing, as in a deleted message. */
const textOf = ({content}: TimelineItemView): string | null | undefined =>
  'caption' in content ? content.caption || null : 'body' in content ? content.body || null : undefined

const withText = (item: TimelineItemView, {text, html}: Edit): TimelineItemView => {
  const now = 'caption' in item.content ? {caption: text} : {body: text ?? '', jumbo: null}
  return {...item, content: {...item.content, ...now, html, edited: true} as TimelineItemView['content']}
}

/** What was typed last here. Of several edits that wait to be sent, the engine shows only the first, and then each as it's sent.
 *  Once it says anything but what came before the last one, it knows better: that one, or an edit from another device. */
export const createNewestEdits = ({item: itemOf, changed}: ChatCore) => {
  const newest = new Map<string, Edit>()
  return {
    /** Returns what to call if it couldn't be handed to the engine. */
    begin: (message: Message, text: OutgoingText): (() => void) => {
      const [id, item] = [eventIdOf(message), itemOf(message)]
      const now = item ? textOf(item) : undefined
      if (now === undefined) return () => {}
      const before = newest.get(id)
      const {body, formatted: html} = toOutgoing(text)
      const edit: Edit = {text: body || null, html, earlier: new Set([...before?.earlier ?? [], ...(before ? [before.text] : []), now]), before, isOver: false, failed: false, shown: new WeakMap()}
      newest.set(id, edit)
      void changed(message.roomId)
      return () => {
        edit.failed = true
        let last = newest.get(id)
        while (last?.failed) last = last.before
        if (last) newest.set(id, last)
        else newest.delete(id)
        void changed(message.roomId)
      }
    },
    shown: (item: TimelineItemView): TimelineItemView => {
      const edit = newest.get(item.event_id ?? '')
      if (!edit || edit.isOver) return item
      const now = textOf(item)
      if (now === undefined || !edit.earlier.has(now)) {
        edit.isOver = true
        return item
      }
      const shown = edit.shown.get(item) ?? withText(item, edit)
      edit.shown.set(item, shown)
      return shown
    },
  }
}
export type NewestEdits = ReturnType<typeof createNewestEdits>
