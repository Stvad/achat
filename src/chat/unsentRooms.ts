import type {RoomListItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import {NOTICES} from './calls'
import {remembered, type ChatCore} from './core'
import {readRaw} from './lastSaid'
import {fieldsOf} from './raw'
import {possibleTime} from './time'

/** What's the latest event of other rooms for the engine. And what can't be read yet, because nothing here tells when its key comes. */
const SAID = ['m.room.message', 'm.room.encrypted', 'm.sticker', 'org.matrix.msc3381.poll.start', 'm.call.invite', ...NOTICES]
/** Much of it can be edits, or steps in passing (`createLastSaid`). */
const NEARBY = 50

type Newest = Pick<RoomSummary, 'lastActivity' | 'lastEventId'>

const withNewest = remembered((room: RoomSummary) => remembered((newest: Newest): RoomSummary =>
  ({...room, ...newest, lastActivity: Math.max(room.lastActivity, newest.lastActivity)})))

/**
 * While a message of one's own wasn't sent, that's the latest one for the engine, whatever comes after it. The list goes on showing it.
 * But its place there goes by the newest message, or nobody would notice what others write.
 */
export const createUnsentRooms = ({engine, userId}: ChatCore, changed: () => void) => {
  /** `view`: the engine's, a new one whenever anything in the room changes. Null if looking failed: then the next change in the list tries again. */
  const rooms = new Map<string, {view: RoomListItemView | null; newest: Newest | null}>()

  const isSaid = (event: unknown) => {
    const content = fieldsOf(fieldsOf(event).content) // empty once it's deleted
    const {isStep, edits} = readRaw(event, userId)
    return Object.keys(content).length > 0 && content.msgtype !== 'm.key.verification.request' && !isStep && edits === null
  }
  /** Only among what's on the device. By time only between the types: each comes from the newest on, and a sender's clock can be wrong. */
  const look = async (roomId: string): Promise<Newest | null> => {
    const ofEach = await Promise.all(SAID.map(event_type => engine.rpc.timeline.events({room_id: roomId, event_type, limit: NEARBY})))
    const [newest] = ofEach.flatMap(events => events.find(isSaid) ?? []).map(event => readRaw(event, userId)).toSorted((a, b) => b.at - a.at)
    return newest ? {lastActivity: possibleTime(newest.at), lastEventId: newest.id} : null
  }
  const startLooking = (view: RoomListItemView) => {
    const mine: {view: RoomListItemView | null; newest: Newest | null} = {view, newest: rooms.get(view.room_id)?.newest ?? null}
    rooms.set(view.room_id, mine)
    look(view.room_id).then(newest => {
      if (!newest || newest.lastEventId === mine.newest?.lastEventId) return // or there are only edits since, more than it looks through
      mine.newest = newest
      changed()
    }).catch(error => {
      mine.view = null
      console.warn('What came after an unsent message isn’t known', error)
    })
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
