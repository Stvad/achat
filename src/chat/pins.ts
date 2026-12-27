import type {CoreEvent} from '@/engine/generated/protocol'
import type {ChatApi, Quote} from './api'
import {eventIdOf, type ChatCore} from './core'
import {follow, type Followed} from './follow'
import {until, within} from './until'

const ANSWERED_WITHIN_MS = 30_000
const HEARD_WITHIN_MS = 10_000

interface Pinned {
  /** In the order in which they were pinned. */
  ids: readonly string[] | null
  mayChange: boolean
  watchers: number
  following: Followed | null
  shown: readonly Quote[]
}

const changesPowers = (event: CoreEvent) => event.type === 'timeline_diff' && event.diffs
  .flatMap(diff => ('values' in diff ? diff.values : 'value' in diff ? [diff.value] : []))
  .some(({content}) => content.kind === 'state_event' && content.event_type === 'm.room.power_levels')

/** The list of ids is never encrypted, so a dishonest server can pin any message, one it made up included. What's shown of
 *  each is a quote (`replies.ts`), with its warning. */
export const createPins = ({engine, changed, onGap}: Pick<ChatCore, 'engine' | 'changed' | 'onGap'>, {quotesOf}: {quotesOf(roomId: string, ids: readonly string[]): readonly Quote[]}): ChatApi['pins'] => {
  const {timeline, members} = engine.rpc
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
  const askAgain = () => known.forEach((pinned, roomId) => pinned.watchers > 0 && void askWhetherAllowed(roomId, pinned))
  engine.onEvent(event => { if (changesPowers(event)) askAgain() })
  onGap(askAgain)

  const isPinned = (roomId: string, eventId: string | null) => eventId !== null && !!known.get(roomId)?.ids?.includes(eventId)
  const mayChange = (roomId: string) => known.get(roomId)?.mayChange ?? false
  /** One at a time: the engine sends the whole list, so without having heard of the last change it would undo that. */
  const change = async (roomId: string, eventId: string, to: boolean) => {
    const done = (last.get(roomId) ?? Promise.resolve()).catch(() => {}).then(async () => {
      if (isPinned(roomId, eventId) === to) return
      await within(ANSWERED_WITHIN_MS, timeline.setPinned({room_id: roomId, event_id: eventId, pinned: to}), 'The server doesn’t answer, so it isn’t known whether that worked. Look again later.')
      await until(() => isPinned(roomId, eventId) === to, HEARD_WITHIN_MS)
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
