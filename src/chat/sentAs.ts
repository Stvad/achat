import type {TimelineItemView} from '@/engine/generated/protocol'

type Item = Pick<TimelineItemView, 'id' | 'event_id' | 'transaction_id' | 'is_own'>

/** What this device called its messages before they were sent. The engine forgets that once it has the server's copy, but
 *  the copy takes over the row, within one list. For as long as achat is open. */
export const createSentAs = () => {
  const names = new Map<string, string>()
  return {
    of: ({event_id: eventId, transaction_id: own}: Item): string | null => own ?? (eventId === null ? null : names.get(eventId) ?? null),
    /** Call it with everything new in one list, in order, before anybody reads the list. */
    follow: () => {
      const rows = new Map<string, string>()
      return (items: readonly Item[]) => items.filter(({is_own: isMine}) => isMine).forEach(({id, event_id: eventId, transaction_id: own}) => {
        if (own !== null) rows.set(id, own)
        const name = rows.get(id)
        if (name !== undefined && eventId !== null) names.set(eventId, name)
      })
    },
  }
}
