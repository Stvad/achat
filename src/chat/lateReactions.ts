import type {ReactionGroup, TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi} from './api'
import {remembered, type ChatCore} from './core'
import {isMessage, repliesTo} from './message'

type Known = Map<string, readonly ReactionGroup[]>
const without = (groups: readonly ReactionGroup[], isIn: (key: string, sender: string) => boolean): readonly ReactionGroup[] =>
  groups.map(group => ({...group, senders: group.senders.filter(sender => !isIn(group.key, sender))})).filter(({senders}) => senders.length > 0)
const has = (groups: readonly ReactionGroup[], key: string, sender: string) => groups.some(group => group.key === key && group.senders.includes(sender))

/** The engine takes reactions from what a list has loaded. The messages around an old one have only those that came
 *  soon after, so the server is asked for the others. */
export const createLateReactions = ({engine, userId, changed}: ChatCore) => {
  const {messages} = engine.rpc
  /** Those that no list has, by message. */
  const late: Known = new Map()
  const withLate = (groups: readonly ReactionGroup[]) => remembered((item: TimelineItemView): TimelineItemView => ({...item, reactions: [
    ...item.reactions.map(own => ({...own, senders: [...own.senders, ...groups.find(({key}) => key === own.key)?.senders ?? []]})),
    ...groups.filter(({key}) => !item.reactions.some(own => own.key === key)),
  ]}))
  const adding = new Map<string, {groups: readonly ReactionGroup[]; add: ReturnType<typeof withLate>}>()
  return {
    /** With what the server said. From when the engine knows a reaction, it alone says whether it's still there. */
    shown: (item: TimelineItemView): TimelineItemView => {
      const before = late.get(item.event_id ?? '')
      if (!before) return item
      const isKnown = before.some(({key, senders}) => senders.some(sender => has(item.reactions, key, sender)))
      const groups = isKnown ? without(before, (key, sender) => has(item.reactions, key, sender)) : before
      late.set(item.event_id!, groups)
      if (!groups.length) return item
      const known = adding.get(item.event_id!)
      const {add} = known?.groups === groups ? known : {add: withLate(groups)}
      adding.set(item.event_id!, {groups, add})
      return add(item)
    },
    /** One after the other, those next to `eventId` first. */
    ask: async (roomId: string, items: readonly TimelineItemView[], eventId: string, isOpen: () => boolean): Promise<void> => {
      const middle = items.findIndex(({event_id}) => event_id === eventId)
      const wanted = items.map((item, i) => ({item, far: Math.abs(i - middle)})).filter(({item}) => item.event_id !== null && isMessage(item) && repliesTo(item) === null)
      for (const {item: {event_id: id}} of wanted.sort((a, b) => a.far - b.far)) {
        if (!isOpen()) return
        const groups = await messages.eventReactions({room_id: roomId, event_id: id!})
        if (!groups.length && !late.has(id!)) continue
        late.set(id!, groups)
        void changed(roomId)
      }
    },
    /** The engine would add your own once more, and the server refuses that. Says whether it was one of these. */
    takeBack: async ({roomId, eventId}: Parameters<ChatApi['reactions']['toggle']>[0], key: string): Promise<boolean> => {
      if (eventId === null || !has(late.get(eventId) ?? [], key, userId)) return false
      await messages.redactReaction({room_id: roomId, event_id: eventId, key, sender: userId})
      late.set(eventId, without(late.get(eventId) ?? [], (which, sender) => which === key && sender === userId))
      void changed(roomId)
      return true
    },
  }
}
export type LateReactions = ReturnType<typeof createLateReactions>
