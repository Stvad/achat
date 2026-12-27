import type {ReactionGroup, TimelineItemView} from '@/engine/generated/protocol'
import {EngineError} from '@/engine/engine'
import type {ChatApi} from './api'
import {nearest} from './around'
import {isRefused, remembered, type ChatCore} from './core'
import {fieldsOf, redactedBy} from './raw'
import {within} from './until'

/** The most a server gives at once, and how often it's asked for more under one message. */
const PAGE = 100
const MOST_PAGES = 10
const FIRST_WAIT_MS = 1000
const LONGEST_WAIT_MS = 60_000
/** The engine sets no limit. */
const ANSWER_MS = 30_000

interface Reaction {
  /** The server's id of the reaction itself. */
  id: string
  key: string
  sender: string
}

const isId = (value: unknown): value is string => typeof value === 'string' && value !== ''
/** Whoever sent it, and the server, chose what's in there. */
const toReactions = (eventId: string, event: unknown): Reaction[] => {
  const {event_id: id, type, sender, content} = fieldsOf(event)
  const {rel_type: relation, event_id: about, key} = fieldsOf(fieldsOf(content)['m.relates_to'])
  return type === 'm.reaction' && relation === 'm.annotation' && about === eventId && isId(id) && isId(sender) && isId(key) ? [{id, key, sender}] : []
}

const has = (groups: readonly ReactionGroup[], key: string, sender: string) => groups.some(group => group.key === key && group.senders.includes(sender))
const adding = (reactions: readonly Reaction[]) => remembered((item: TimelineItemView): TimelineItemView => {
  const groups = new Map(item.reactions.map(group => [group.key, group]))
  for (const {key, sender} of reactions) {
    const group = groups.get(key) ?? {key, senders: []}
    if (!group.senders.includes(sender)) groups.set(key, {...group, senders: [...group.senders, sender]})
  }
  return {...item, reactions: [...groups.values()]}
})

/** The engine takes reactions from what a list has loaded. The messages around an old one have only those that came
 *  soon after, so the server is asked for the others. */
export const createLateReactions = ({engine, userId, changed, onDispose}: ChatCore) => {
  const {messages, timeline} = engine.rpc
  /** Those that no list has, by message. */
  const late = new Map<string, {roomId: string; reactions: readonly Reaction[]; add: ReturnType<typeof adding>}>()
  const reactionsTo = (eventId: string) => late.get(eventId)?.reactions ?? []
  const put = (roomId: string, eventId: string, reactions: readonly Reaction[]) => {
    if (reactions.length) late.set(eventId, {roomId, reactions, add: adding(reactions)})
    else late.delete(eventId)
  }

  /** What was taken back, by room: anybody can name an id from another one. An answer can be from before. */
  const gone = new Set<string>()
  const isThere = (roomId: string) => ({id}: Reaction) => !gone.has(`${roomId} ${id}`)
  // Turned on by `createCalls` for every open room. The engine itself says nothing about a reaction that no list has.
  onDispose(engine.onEvent(event => {
    if (event.type !== 'widget_room_event') return
    const heard = fieldsOf(event.event)
    const ids = redactedBy(heard)
    for (const id of ids) gone.add(`${String(heard.room_id)} ${id}`)
    for (const [eventId, {roomId, reactions}] of ids.length ? late : []) {
      const still = reactions.filter(isThere(roomId))
      if (still.length === reactions.length) continue
      put(roomId, eventId, still)
      void changed(roomId)
    }
  }))

  /** With what the server said. From when the engine knows a reaction, it alone says whether it's still there. */
  const shown = (item: TimelineItemView): TimelineItemView => {
    const known = late.get(item.event_id ?? '')
    if (!known || item.content.kind === 'redacted') return item
    const own = known.reactions.filter(({key, sender}) => !has(item.reactions, key, sender))
    if (own.length === known.reactions.length) return known.add(item)
    put(known.roomId, item.event_id!, own)
    return shown(item)
  }

  /** No request brings them for several messages. */
  const ask = async (roomId: string, eventId: string) => {
    const events: unknown[] = []
    let from: string | null = null
    for (let page = 0; page < MOST_PAGES; page++) {
      const answer: Awaited<ReturnType<typeof timeline.roomEventRelations>> =
        await timeline.roomEventRelations({room_id: roomId, event_id: eventId, rel_type: 'm.annotation', event_type: 'm.reaction', from, limit: PAGE})
      events.push(...answer.chunk)
      from = answer.next_batch
      if (from === null) break
    }
    const reactions = events.flatMap(event => toReactions(eventId, event)).filter(isThere(roomId))
    if (!reactions.length && !late.has(eventId)) return
    put(roomId, eventId, reactions)
    void changed(roomId)
  }
  /** The messages of a list that nobody has asked about yet. */
  const left = new WeakMap<object, string[]>()
  /** Whether somebody still looks, for each list that's being asked about. */
  const running = new WeakMap<object, () => boolean>()
  /** Until then the server is left alone, whichever list it's about. */
  let quietUntil = 0

  return {
    shown,
    /** Asks about what `list` has, one after the other, those next to `eventId` first, for as long as `isWanted`. Called
     *  again for the same list, it goes on where it was. */
    follow: async (roomId: string, list: {items: readonly TimelineItemView[]}, eventId: string, isWanted: () => boolean): Promise<void> => {
      const isRunning = running.has(list)
      running.set(list, isWanted)
      if (isRunning) return
      const ids = left.get(list) ?? nearest(list.items, eventId).map(({id}) => id)
      left.set(list, ids)
      let failures = 0
      while (running.get(list)!() && ids.length) {
        const wait = quietUntil - Date.now()
        if (wait > 0) {
          await new Promise(resolve => setTimeout(resolve, Math.min(wait, LONGEST_WAIT_MS)))
          continue
        }
        const id = ids.shift()!
        try {
          await within(ANSWER_MS, ask(roomId, id), 'The server didn’t answer in time.')
          failures = 0
        } catch (error) {
          if (isRefused(error)) continue
          if (error instanceof EngineError && error.code === 'unsupported') ids.length = 0
          else ids.push(id) // last, or one that always fails would hold up the others
          if (!failures) console.warn('Reactions may be missing', error)
          const [own, asked] = [Math.min(FIRST_WAIT_MS * 2 ** failures++, LONGEST_WAIT_MS), (error instanceof EngineError && error.retryAfterMs) || 0]
          quietUntil = Math.max(quietUntil, Date.now() + Math.max(own, asked))
        }
      }
      running.delete(list)
    },
    /** The engine would add your own once more, and the server refuses that. Says whether it was one of these. */
    takeBack: async ({roomId, eventId, reactions}: Parameters<ChatApi['reactions']['toggle']>[0], key: string): Promise<boolean> => {
      // Elsewhere it can be gone already.
      const isShown = reactions.some(one => one.key === key && one.mine)
      const isMine = (one: Reaction) => one.key === key && one.sender === userId
      const mine = eventId === null ? [] : reactionsTo(eventId).filter(isMine)
      if (eventId === null || !isShown || !mine.length) return false
      const show = (reactions: readonly Reaction[]) => {
        put(roomId, eventId, reactions)
        void changed(roomId)
      }
      show(reactionsTo(eventId).filter(one => !isMine(one)))
      await messages.redactReaction({room_id: roomId, event_id: eventId, key, sender: userId}).catch(error => {
        // Others can have come and gone meanwhile, and it can have worked although the answer was lost.
        show([...reactionsTo(eventId), ...mine.filter(isThere(roomId))])
        throw error
      })
      return true
    },
  }
}
export type LateReactions = ReturnType<typeof createLateReactions>
