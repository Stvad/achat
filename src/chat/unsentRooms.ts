import type {RoomListItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import {remembered, type ChatCore} from './core'
import {readRaw} from './lastSaid'
import {fieldsOf} from './raw'
import {possibleTime} from './time'

/** What moves a room up in the list, also while it can't be read yet. */
const SAID = ['m.room.message', 'm.room.encrypted', 'm.sticker', 'org.matrix.msc3381.poll.start']
/** Steps in passing (`createLastSaid`) can be among them. */
const NEARBY = 10

type Newest = Pick<RoomSummary, 'lastActivity' | 'lastEventId'>

const withNewest = remembered((room: RoomSummary) => remembered((newest: Newest): RoomSummary =>
  ({...room, ...newest, lastActivity: Math.max(room.lastActivity, newest.lastActivity)})))

/**
 * While a message of one's own wasn't sent, that's the latest one for the engine, whatever comes after it. The list goes on showing it.
 * But its place there goes by the newest message, or nobody would notice what others write.
 */
export const createUnsentRooms = ({engine, userId}: ChatCore, changed: () => void) => {
  /** `view`: the engine's, a new one whenever anything in the room changes. */
  const rooms = new Map<string, {view: RoomListItemView; newest: Newest | null}>()

  /** Only among what's on the device. */
  const look = async (roomId: string): Promise<Newest | null> => {
    const events = (await Promise.all(SAID.map(event_type => engine.rpc.timeline.events({room_id: roomId, event_type, limit: NEARBY})))).flat()
    const said = events.filter(event => Object.keys(fieldsOf(fieldsOf(event).content)).length > 0).map(event => readRaw(event, userId)).filter(({isStep}) => !isStep)
    const [newest] = said.toSorted((a, b) => b.at - a.at)
    return newest ? {lastActivity: possibleTime(newest.at), lastEventId: newest.id} : null
  }
  const startLooking = (view: RoomListItemView) => {
    const mine = {view, newest: rooms.get(view.room_id)?.newest ?? null}
    rooms.set(view.room_id, mine)
    look(view.room_id).then(newest => {
      if (newest?.lastEventId === mine.newest?.lastEventId) return
      mine.newest = newest
      changed()
    }).catch(error => console.warn('What came after an unsent message isn’t known', error))
  }
  return {
    /** The same summary, with the time of the newest message. The same object as long as nothing changes. */
    addTo: (view: RoomListItemView, room: RoomSummary): RoomSummary => {
      if (!room.unsent) {
        rooms.delete(room.id)
        return room
      }
      if (rooms.get(room.id)?.view !== view) startLooking(view)
      const {newest} = rooms.get(room.id)!
      return newest ? withNewest(room)(newest) : room
    },
  }
}
