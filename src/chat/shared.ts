import type {RoomListItemView, VectorDiff} from '@/engine/generated/protocol'
import type {ChatApi} from './api'
import type {ChatCore} from './core'

const typeOf = (name: string) => `dev.achat.room.${name}`

type Content = Readonly<Record<string, unknown>>
/** Matrix can't delete state, so taking it away leaves an empty object. */
const toContent = (raw: unknown): Content | null =>
  (typeof raw === 'object' && raw && !Array.isArray(raw) && Object.keys(raw).length ? raw as Content : null)

const roomsIn = (diffs: readonly VectorDiff<RoomListItemView>[]) =>
  new Set(diffs.flatMap(diff => ('values' in diff ? diff.values : 'value' in diff ? [diff.value] : [])).map(({room_id}) => room_id))

export const createShared = ({engine, changed, onDispose}: ChatCore): ChatApi['shared'] => {
  const {room_state, members} = engine.rpc
  /** Those that someone asked about. */
  const known = new Map<string, {roomId: string; refresh(): Promise<void>; content: Content | null}>()

  const follow = (roomId: string, name: string) => {
    const key = `${roomId} ${name}`
    const before = known.get(key)
    if (before) return before
    let [asked, answered] = [0, 0]
    const entry = {
      roomId, content: null as Content | null,
      refresh: async () => {
        const mine = ++asked
        const content = toContent(await room_state.event({room_id: roomId, event_type: typeOf(name), state_key: ''}))
        if (mine < answered) return
        answered = mine
        if (JSON.stringify(content) === JSON.stringify(entry.content)) return
        entry.content = content
        void changed()
      },
    }
    known.set(key, entry)
    return entry
  }
  const refresh = (entry: ReturnType<typeof follow>) => void entry.refresh().catch(error => console.warn('What a room shares couldn’t be read', error))

  // The engine has no event for this kind of state, but tells of every change to a room.
  onDispose(engine.onEvent(event => {
    if (event.type !== 'room_list_diff' || !known.size) return
    const rooms = roomsIn(event.diffs)
    known.forEach(entry => rooms.has(entry.roomId) && refresh(entry))
  }))

  return {
    read: (roomId, name) => {
      const isNew = !known.has(`${roomId} ${name}`)
      const entry = follow(roomId, name)
      if (isNew) refresh(entry)
      return entry.content
    },
    maySave: async (roomId, name) => {
      const [{own_power_level}, {events, state_default}] = await Promise.all([members.permissions({room_id: roomId}), members.powerLevels({room_id: roomId})])
      return own_power_level >= (events[typeOf(name)] ?? state_default)
    },
    save: async (roomId, name, content) => {
      await room_state.sendEvent({room_id: roomId, event_type: typeOf(name), state_key: '', content: content ?? {}})
      await follow(roomId, name).refresh()
    },
  }
}
