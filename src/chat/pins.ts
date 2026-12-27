import type {ChatApi, Quote} from './api'
import {eventIdOf, type ChatCore} from './core'
import {hasState} from './diffs'
import {follow, type Followed} from './follow'
import {until, within} from './until'

/** The next change in the same room waits for the answer, so there has to be an end to that. */
const ANSWERED_WITHIN_MS = 30_000
const HEARD_WITHIN_MS = 10_000
const PINNED = 'm.room.pinned_events'

interface Pinned {
  /** In the order in which they were pinned. */
  ids: readonly string[] | null
  mayChange: boolean
  watchers: number
  following: Followed | null
  shown: readonly Quote[]
}
interface Parts {
  quotesOf(roomId: string, ids: readonly string[]): readonly Quote[]
  /** For when something that couldn't be shown before may be there now, or changed unnoticed. */
  lookAgain(roomId: string, ids: readonly string[]): void
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** With anything else in the list, the engine can't read it at all. */
const isId = (value: unknown): value is string => typeof value === 'string' && value.startsWith('$')

/** The list of ids is never encrypted, so a dishonest server can pin any message, one it made up included. What's shown of
 *  each is a quote (`replies.ts`), with its warning. */
export const createPins = ({engine, changed, onGap, onDispose}: ChatCore, {quotesOf, lookAgain}: Parts): ChatApi['pins'] => {
  const {timeline, members, room_state} = engine.rpc
  const known = new Map<string, Pinned>()
  /** The last change in each room. */
  const last = new Map<string, Promise<void>>()

  const setIds = (pinned: Pinned, ids: readonly string[]) => {
    pinned.ids = [...new Set(ids)]
    void changed()
  }
  const askWhetherAllowed = (roomId: string, pinned: Pinned) => members.permissions({room_id: roomId}).then(({can_pin: mayChange}) => {
    if (mayChange === pinned.mayChange) return
    pinned.mayChange = mayChange
    void changed()
  }).catch(error => console.warn('Whether this person may pin messages isn’t known', error))
  const eachWatched = (act: (roomId: string, pinned: Pinned) => void) => known.forEach((pinned, roomId) => pinned.watchers > 0 && act(roomId, pinned))
  const lookAgainIn = (roomId: string, {ids}: Pinned) => lookAgain(roomId, ids ?? [])

  let readsBackup = false
  onDispose(engine.onEvent(event => {
    if (event.type === 'timeline_diff' && hasState(event.diffs, 'm.room.power_levels')) eachWatched(askWhetherAllowed)
    if (event.type !== 'encryption_status') return
    if (event.status.backup_unlocked && !readsBackup) eachWatched(lookAgainIn)
    readsBackup = event.status.backup_unlocked
  }))
  onGap(() => eachWatched((roomId, pinned) => {
    void askWhetherAllowed(roomId, pinned)
    lookAgainIn(roomId, pinned)
  }))

  const isPinned = (roomId: string, eventId: string | null) => eventId !== null && !!known.get(roomId)?.ids?.includes(eventId)
  const mayChange = (roomId: string) => known.get(roomId)?.mayChange ?? false
  /** From the server. Every change sends the whole list, so an old copy would undo what others changed since. The engine's own
   *  `setPinned` sends what it last heard. */
  const listIn = async (roomId: string): Promise<{content: Record<string, unknown>; ids: readonly string[]}> => {
    const state = await room_state.fullState({room_id: roomId})
    const content = state.filter(isObject).find(({type, state_key}) => type === PINNED && state_key === '')?.content
    if (!isObject(content)) return {content: {}, ids: []}
    return {content, ids: Array.isArray(content.pinned) ? [...new Set(content.pinned.filter(isId))] : []}
  }
  const change = async (roomId: string, eventId: string, to: boolean) => {
    const done = (last.get(roomId) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const {content, ids} = await within(ANSWERED_WITHIN_MS, listIn(roomId), 'The server doesn’t answer, so nothing was changed. Try again later.')
      if (ids.includes(eventId) === to) return
      const pinned = to ? [...ids, eventId] : ids.filter(id => id !== eventId)
      const sent = room_state.sendEvent({room_id: roomId, event_type: PINNED, state_key: '', content: {...content, pinned}})
      await within(ANSWERED_WITHIN_MS, sent, 'The server doesn’t answer, so it isn’t known whether that worked. It may still happen later, and that would undo any pins you change here before then. Wait a while, then look again.')
      // Nobody would hear of it in a room that nobody looks at.
      await until(() => !known.get(roomId)?.watchers || isPinned(roomId, eventId) === to, HEARD_WITHIN_MS)
    })
    last.set(roomId, done)
    await done
  }

  return {
    list: roomId => {
      const pinned = known.get(roomId)
      if (!pinned?.ids) return null
      const now = quotesOf(roomId, pinned.ids.toReversed())
      if (JSON.stringify(now) !== JSON.stringify(pinned.shown)) pinned.shown = now
      return pinned.shown
    },
    watch: roomId => {
      const pinned = known.get(roomId) ?? {ids: null, mayChange: false, watchers: 0, following: null, shown: []}
      known.set(roomId, pinned)
      if (pinned.watchers++ === 0) {
        pinned.following = follow(engine, () => timeline.subscribePins({room_id: roomId}), ({pins}) => setIds(pinned, pins.pinned_ids), event => {
          if (event.type !== 'pinned_view_diff') return
          for (const each of event.changes) if (each.op === 'pins') setIds(pinned, each.pins.pinned_ids)
        })
        pinned.following.started.catch(error => console.warn('What’s pinned here isn’t known', error))
        void askWhetherAllowed(roomId, pinned)
        lookAgainIn(roomId, pinned)
      }
      let isWatching = true
      return () => {
        if (!isWatching) return
        isWatching = false
        if (--pinned.watchers === 0) pinned.following?.stop()
      }
    },
    isPinned: ({roomId, eventId}) => isPinned(roomId, eventId),
    mayChange,
    canPin: ({roomId, eventId, status, kind}) => mayChange(roomId) && status === 'sent' && kind !== 'deleted' && !isPinned(roomId, eventId),
    pin: message => change(message.roomId, eventIdOf(message), true),
    unpin: ({roomId, eventId}) => (eventId === null ? Promise.resolve() : change(roomId, eventId, false)),
  }
}
