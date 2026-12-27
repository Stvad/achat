import type {ReactionGroup, TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi} from './api'
import {nearest} from './around'
import {remembered, type ChatCore} from './core'

const without = (groups: readonly ReactionGroup[], isIn: (key: string, sender: string) => boolean): readonly ReactionGroup[] =>
  groups.map(group => ({...group, senders: group.senders.filter(sender => !isIn(group.key, sender))})).filter(({senders}) => senders.length > 0)
const has = (groups: readonly ReactionGroup[], key: string, sender: string) => groups.some(group => group.key === key && group.senders.includes(sender))
const withOne = (groups: readonly ReactionGroup[], key: string, sender: string): readonly ReactionGroup[] =>
  (groups.some(group => group.key === key) ? groups.map(group => (group.key === key ? {...group, senders: [...group.senders, sender]} : group)) : [...groups, {key, senders: [sender]}])
const adding = (groups: readonly ReactionGroup[]) => remembered((item: TimelineItemView): TimelineItemView => ({...item, reactions: [
  ...item.reactions.map(own => ({...own, senders: [...own.senders, ...groups.find(({key}) => key === own.key)?.senders ?? []]})),
  ...groups.filter(({key}) => !item.reactions.some(own => own.key === key)),
]}))

/** The engine takes reactions from what a list has loaded. The messages around an old one have only those that came
 *  soon after, so the server is asked for the others. */
export const createLateReactions = ({engine, userId, changed}: ChatCore) => {
  const {messages} = engine.rpc
  /** Those that no list has, by message. */
  const late = new Map<string, {groups: readonly ReactionGroup[]; add: ReturnType<typeof adding>}>()
  const put = (eventId: string, groups: readonly ReactionGroup[]) => {
    if (groups.length) late.set(eventId, {groups, add: adding(groups)})
    else late.delete(eventId)
  }
  /** With what the server said. From when the engine knows a reaction, it alone says whether it's still there. */
  const shown = (item: TimelineItemView): TimelineItemView => {
    const known = late.get(item.event_id ?? '')
    if (!known || item.content.kind === 'redacted') return item
    const isIn = (key: string, sender: string) => has(item.reactions, key, sender)
    if (!known.groups.some(({key, senders}) => senders.some(sender => isIn(key, sender)))) return known.add(item)
    put(item.event_id!, without(known.groups, isIn))
    return shown(item)
  }
  return {
    shown,
    /** One after the other, those next to `eventId` first. */
    ask: async (roomId: string, items: readonly TimelineItemView[], eventId: string, isOpen: () => boolean): Promise<void> => {
      for (const {id} of nearest(items, eventId)) {
        if (!isOpen()) return
        const groups = await messages.eventReactions({room_id: roomId, event_id: id})
        if (!groups.length && !late.has(id)) continue
        put(id, groups)
        void changed(roomId)
      }
    },
    /** The engine would add your own once more, and the server refuses that. Says whether it was one of these. */
    takeBack: async ({roomId, eventId, reactions}: Parameters<ChatApi['reactions']['toggle']>[0], key: string): Promise<boolean> => {
      const groupsNow = () => late.get(eventId ?? '')?.groups ?? []
      // Elsewhere it can be gone already.
      const isShown = reactions.some(one => one.key === key && one.mine)
      if (eventId === null || !isShown || !has(groupsNow(), key, userId)) return false
      const show = (groups: readonly ReactionGroup[]) => {
        put(eventId, groups)
        void changed(roomId)
      }
      show(without(groupsNow(), (which, sender) => which === key && sender === userId))
      await messages.redactReaction({room_id: roomId, event_id: eventId, key, sender: userId}).catch(error => {
        show(withOne(groupsNow(), key, userId)) // others can have come and gone meanwhile
        throw error
      })
      return true
    },
  }
}
export type LateReactions = ReturnType<typeof createLateReactions>
