import type {ChatApi, Quote} from './api'
import {eventIdOf, isClosed, type ChatCore} from './core'
import {hasState} from './diffs'
import {follow, type Followed} from './follow'
import {within} from './until'

/** The engine sets no limit to a request. */
const ANSWERED_WITHIN_MS = 30_000
/** As many as the line under the header tries (`TRIED` in src/features/pins). Whoever may pin can pin thousands. */
const NEWEST = 5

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

/** The list of ids is never encrypted, so a dishonest server can pin any message, one it made up included. What's shown of
 *  each is a quote (`replies.ts`), with its warning. */
export const createPins = (core: ChatCore, {quotesOf, lookAgain}: Parts): ChatApi['pins'] => {
  const {engine, changed, onGap, onDispose} = core
  const {timeline, members} = engine.rpc
  const known = new Map<string, Pinned>()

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
  const lookAgainIn = (roomId: string, {ids}: Pinned) => lookAgain(roomId, (ids ?? []).slice(-NEWEST).toReversed())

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
  const mayChange = (roomId: string) => !isClosed(core, roomId) && (known.get(roomId)?.mayChange ?? false)
  /** The engine changes the server's list, not the one it last heard, and one change at a time. */
  const change = async (roomId: string, eventId: string, to: boolean) => {
    await within(ANSWERED_WITHIN_MS, timeline.setPinned({room_id: roomId, event_id: eventId, pinned: to}), 'The server doesn’t answer, so it isn’t known whether that worked. Look again later.')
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
