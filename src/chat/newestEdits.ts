import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message, OutgoingText} from './api'
import {eventIdOf, remembered, type ChatCore} from './core'
import {toOutgoing} from '../../shared/markdown'

/** What someone can change about it. Undefined if there's nothing, as in a deleted message. */
export const textOf = ({content}: TimelineItemView): string | null | undefined =>
  'caption' in content ? content.caption || null : 'body' in content ? content.body || null : undefined

const withText = (text: string | null, html: string | null) => remembered((item: TimelineItemView): TimelineItemView => {
  const now = 'caption' in item.content ? {caption: text} : {body: text ?? '', jumbo: null}
  return {...item, content: {...item.content, ...now, html, edited: true} as TimelineItemView['content']}
})

interface Edit {
  text: string | null
  apply: (item: TimelineItemView) => TimelineItemView
  failed: boolean
}
/** How far the engine is with them in one of its lists: what it says, the first edit it hasn't said yet, and the first since it
 *  said something that wasn't typed here. */
interface Progress {text: string | null; next: number; since: number}

/** What was typed last here. Of several edits that wait to be sent, the engine shows only the first, and then each as it's sent. */
export const createNewestEdits = ({item: itemOf, changed}: ChatCore) => {
  /** By message: what it said before the first one, and all that were typed since the app started, in order. */
  const typed = new Map<string, {before: string | null; edits: Edit[]; progress: Map<string, Progress>}>()
  return {
    /** Returns what to call if the engine doesn't take it. */
    begin: (message: Message, text: OutgoingText): (() => void) => {
      const [id, item] = [eventIdOf(message), itemOf(message)]
      const before = item ? textOf(item) : undefined
      if (before === undefined) return () => {}
      const {body, formatted} = toOutgoing(text)
      const edit = {text: body || null, apply: withText(body || null, formatted), failed: false}
      const known = typed.get(id) ?? {before, edits: [], progress: new Map<string, Progress>()}
      known.edits.push(edit)
      typed.set(id, known)
      void changed(message.roomId)
      return () => {
        edit.failed = true
        void changed(message.roomId)
      }
    },
    /** `place` is the list that the item is from: a thread's can be behind its room's. */
    shownIn: (place: string) => (item: TimelineItemView): TimelineItemView => {
      const known = typed.get(item.event_id ?? '')
      const now = textOf(item)
      if (!known || now === undefined) return item
      const {before, edits, progress} = known
      const at = progress.get(place) ?? {text: before, next: 0, since: 0}
      progress.set(place, at)
      if (now !== at.text) {
        at.text = now
        const said = edits.findIndex(({text}, i) => i >= at.next && text === now)
        if (said < 0) at.since = edits.length
        else at.next = said + 1
      }
      while (edits[at.next]?.failed || edits[at.next]?.text === now) at.next++ // typed twice, for example, which nobody can see it say
      const newest = edits.findLastIndex(({failed}) => !failed)
      return newest >= Math.max(at.next, at.since) ? edits[newest].apply(item) : item
    },
  }
}
export type NewestEdits = ReturnType<typeof createNewestEdits>
