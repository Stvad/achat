import type {ChatCore} from './core'

/** Whether this account may delete what others wrote, in the rooms that were opened. Known before anyone asks: in a menu
 *  that's open already, "Delete" would come under the finger. */
export const createModerating = ({engine, engine: {rpc}, changed, onGap, onDispose}: ChatCore) => {
  const rooms = new Map<string, {may: boolean; asked: number}>()
  const ask = async (roomId: string) => {
    const room = rooms.get(roomId)
    if (!room) return
    const mine = ++room.asked
    try {
      const {can_redact_others: may} = await rpc.members.permissions({room_id: roomId})
      if (room.asked !== mine || room.may === may) return
      room.may = may
      void changed()
    } catch (error) {
      console.warn('What you may do in the room isn’t known', error)
    }
  }
  onGap(roomId => void ask(roomId))
  onDispose(engine.onEvent(event => {
    if (event.type === 'power_levels_changed') void ask(event.room_id)
    else if (event.type === 'sync_status' && event.state === 'live') rooms.forEach((_, roomId) => void ask(roomId))
  }))
  return {
    /** Call it whenever a room is opened. */
    look: (roomId: string) => {
      if (!rooms.has(roomId)) rooms.set(roomId, {may: false, asked: 0})
      void ask(roomId)
    },
    mayDeleteOthers: (roomId: string) => rooms.get(roomId)?.may ?? false,
  }
}
