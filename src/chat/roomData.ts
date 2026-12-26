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

interface Entry {
  roomId: string
  type: string
  content: Content | null
  /** The engine's last answer. It keeps one until it hears of a change, so the same again is no news. */
  answer: string | null
  /** Whether a change may have been missed. */
  stale: boolean
  /** Counts reads, so that a slow one can't undo what a later one found. */
  asked: number
  shown: number
}

export const createRoomData = ({engine, changed, onDispose}: ChatCore): ChatApi['roomData'] => {
  const {room_state} = engine.rpc
  /** Those that someone asked about. */
  const known = new Map<string, Entry>()

  const show = (entry: Entry, nth: number, raw: unknown) => {
    if (nth < entry.shown) return
    entry.shown = nth
    const content = toContent(raw)
    if (JSON.stringify(content) === JSON.stringify(entry.content)) return
    entry.content = content
    void changed()
  }
  const read = async (entry: Entry) => {
    const nth = ++entry.asked
    const raw = await room_state.event({room_id: entry.roomId, event_type: entry.type, state_key: ''})
    const answer = JSON.stringify(raw)
    if (answer === entry.answer) return
    entry.answer = answer
    show(entry, nth, raw)
  }
  /** Asks the server for all of the room's state, so only when needed. Nothing smaller gets past what the engine kept. */
  const readAgain = async (entry: Entry) => {
    const nth = ++entry.asked
    const state = await room_state.fullState({room_id: entry.roomId}) as {type?: unknown; state_key?: unknown; content?: unknown}[]
    show(entry, nth, state.find(({type, state_key}) => type === entry.type && state_key === '')?.content)
  }
  const unread = (error: unknown) => console.warn('What’s kept in a room couldn’t be read', error)

  const entryOf = (roomId: string, name: string) => {
    const type = typeOf(name)
    const key = `${roomId} ${type}`
    const entry = known.get(key) ?? {roomId, type, content: null, answer: null, stale: false, asked: 0, shown: 0}
    if (!known.has(key)) {
      known.set(key, entry)
      void read(entry).catch(unread)
    }
    return entry
  }

  let connected = true
  const mayHaveMissed = () => {
    if (!known.size) return
    known.forEach(entry => { entry.stale = true })
    void changed() // so that what's on the screen asks again
  }
  onDispose(engine.onEvent(event => {
    if (event.type === 'room_list_diff') {
      const rooms = roomsIn(event.diffs)
      known.forEach(entry => rooms.has(entry.roomId) && void read(entry).catch(unread))
    } else if (event.type === 'sync_status') {
      const isBack = event.state === 'live' && !connected
      connected = event.state === 'live'
      if (isBack) mayHaveMissed()
      // When more happened than one sync brings, a conversation starts over, and nobody says what state was left out.
    } else if (event.type === 'timeline_diff' && event.diffs.some(({op}) => op === 'clear' || op === 'reset')) mayHaveMissed()
  }))

  return {
    read: (roomId, name) => {
      const entry = entryOf(roomId, name)
      if (entry.stale) {
        entry.stale = false
        void readAgain(entry).catch(unread)
      }
      return entry.content
    },
    save: async (roomId, name, content) => {
      const entry = entryOf(roomId, name)
      await room_state.sendEvent({room_id: roomId, event_type: entry.type, state_key: '', content: content ?? {}})
      show(entry, ++entry.asked, content)
    },
  }
}
