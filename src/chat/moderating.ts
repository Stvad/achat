import type {ChatCore} from './core'

/** What this account may do to others' messages, in the rooms that were opened: delete them, and pin any for everyone. Known before anyone asks: in a menu
 *  that's open already, "Delete" would come under the finger. */
export const createModerating = ({engine, engine: {rpc}, changed, onGap, onDispose}: ChatCore) => {
  const rooms = new Map<string, {mayDelete: boolean; mayPin: boolean; asked: number; hasFailed: boolean}>()
  const ask = async (roomId: string) => {
    const room = rooms.get(roomId)
    if (!room) return
    const mine = ++room.asked
    try {
      const {can_redact_others: mayDelete, can_pin: mayPin} = await rpc.members.permissions({room_id: roomId})
      room.hasFailed = false
      if (room.asked !== mine || (room.mayDelete === mayDelete && room.mayPin === mayPin)) return
      Object.assign(room, {mayDelete, mayPin})
      void changed()
    } catch (error) {
      room.hasFailed = true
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
      if (!rooms.has(roomId)) rooms.set(roomId, {mayDelete: false, mayPin: false, asked: 0, hasFailed: false})
      void ask(roomId)
    },
    /** For one that was opened before, and is still at hand. */
    lookAgain: (roomId: string) => { if (rooms.get(roomId)?.hasFailed) void ask(roomId) },
    mayDeleteOthers: (roomId: string) => rooms.get(roomId)?.mayDelete ?? false,
    mayPin: (roomId: string) => rooms.get(roomId)?.mayPin ?? false,
  }
}
