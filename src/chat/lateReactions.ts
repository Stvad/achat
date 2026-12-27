import type {ReactionGroup, TimelineItemView} from '@/engine/generated/protocol'
import {EngineError} from '@/engine/engine'
import type {ChatApi} from './api'
import {nearest} from './around'
import {isRefused, remembered, type ChatCore} from './core'

/** The most a server gives at once, and how often it's asked for more under one message. */
const PAGE = 100
const MOST_PAGES = 10
const FIRST_WAIT_MS = 1000
const LONGEST_WAIT_MS = 60_000
/** A longer one than a timer can be would be over at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1

interface Reaction {
  /** The server's id of the reaction itself. */
  id: string
  key: string
  sender: string
}

type Raw = Partial<Record<string, unknown>>
const fieldsOf = (value: unknown): Raw => (typeof value === 'object' && value !== null ? value as Raw : {})
const isId = (value: unknown): value is string => typeof value === 'string' && value !== ''
/** Whoever sent it, and the server, chose what's in there. */
const toReactions = (eventId: string, event: unknown): Reaction[] => {
  const {event_id: id, type, sender, content} = fieldsOf(event)
  const {rel_type: relation, event_id: about, key} = fieldsOf(fieldsOf(content)['m.relates_to'])
  return type === 'm.reaction' && relation === 'm.annotation' && about === eventId && isId(id) && isId(sender) && isId(key) ? [{id, key, sender}] : []
}

const has = (groups: readonly ReactionGroup[], key: string, sender: string) => groups.some(group => group.key === key && group.senders.includes(sender))
const adding = (reactions: readonly Reaction[]) => remembered((item: TimelineItemView): TimelineItemView => {
  const senders = new Map(item.reactions.map(({key, senders}) => [key, new Set(senders)]))
  for (const {key, sender} of reactions) senders.set(key, (senders.get(key) ?? new Set()).add(sender))
  const known = new Map(item.reactions.map(group => [group.key, group]))
  return {...item, reactions: [...senders].map(([key, all]) => ({...known.get(key), key, senders: [...all]}))}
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

  let asking = 0
  /** Taken back while somebody asks. The answer can be from before. */
  const gone = new Set<string>()
  // Turned on by `createCalls` for every open room. The engine itself says nothing about a reaction that no list has.
  onDispose(engine.onEvent(event => {
    if (event.type !== 'widget_room_event') return
    const {type, room_id: roomId, redacts, content} = fieldsOf(event.event)
    if (type !== 'm.room.redaction') return
    // Which place has it depends on the version of the room.
    const ids = [redacts, fieldsOf(content).redacts].filter(isId)
    if (asking) ids.forEach(id => gone.add(id))
    for (const [eventId, {roomId: itsRoom, reactions}] of late) {
      if (itsRoom !== roomId || !reactions.some(({id}) => ids.includes(id))) continue
      put(itsRoom, eventId, reactions.filter(({id}) => !ids.includes(id)))
      void changed(itsRoom)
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
    asking++
    try {
      const events: unknown[] = []
      let from: string | null = null
      for (let page = 0; page < MOST_PAGES; page++) {
        const answer: Awaited<ReturnType<typeof timeline.roomEventRelations>> =
          await timeline.roomEventRelations({room_id: roomId, event_id: eventId, rel_type: 'm.annotation', event_type: 'm.reaction', from, limit: PAGE})
        events.push(...answer.chunk)
        from = answer.next_batch
        if (from === null) break
      }
      const reactions = events.flatMap(event => toReactions(eventId, event)).filter(({id}) => !gone.has(id))
      if (!reactions.length && !late.has(eventId)) return
      put(roomId, eventId, reactions)
      void changed(roomId)
    } finally {
      if (--asking === 0) gone.clear()
    }
  }
  /** The messages of a list that nobody has asked about yet. */
  const left = new WeakMap<object, string[]>()
  /** Until then the server is left alone, whichever list it's about. */
  let quietUntil = 0

  return {
    shown,
    /** Asks about what `list` has, one after the other, those next to `eventId` first. The function it gives stops that, and the
     *  next call for this list goes on. */
    follow: (roomId: string, list: {items: readonly TimelineItemView[]}, eventId: string): (() => void) => {
      const ids = left.get(list) ?? nearest(list.items, eventId).map(({id}) => id)
      left.set(list, ids)
      const stopped = Promise.withResolvers<void>()
      let isWanted = true
      const pause = async (ms: number) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([stopped.promise, new Promise<void>(resolve => { timer = setTimeout(resolve, Math.min(ms, LONGEST_TIMER_MS)) })])
        clearTimeout(timer)
      }
      void (async () => {
        let failures = 0
        while (isWanted && ids.length) {
          const wait = quietUntil - Date.now()
          if (wait > 0) {
            await pause(wait)
            continue
          }
          const id = ids.shift()!
          try {
            await ask(roomId, id)
            failures = 0
          } catch (error) {
            if (isRefused(error)) continue
            if (!failures) console.warn('Reactions may be missing for now', error)
            ids.push(id) // last, or one that always fails would hold up the others
            const own = Math.min(FIRST_WAIT_MS * 2 ** failures++, LONGEST_WAIT_MS)
            quietUntil = Math.max(quietUntil, Date.now() + ((error instanceof EngineError && error.retryAfterMs) || own))
          }
        }
      })()
      return () => {
        isWanted = false
        stopped.resolve()
      }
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
        show([...reactionsTo(eventId), ...mine]) // others can have come and gone meanwhile
        throw error
      })
      return true
    },
  }
}
export type LateReactions = ReturnType<typeof createLateReactions>
