import type {ChatCore} from './core'
import {follow, type Followed} from './follow'

/** Whether this account may delete what others wrote, in the rooms that are open. Known before anyone asks: in a menu
 *  that's open already, "Delete" would come under the finger. */
export const createModerating = ({engine, engine: {rpc}, changed, onGap, onDispose}: ChatCore) => {
  const rooms = new Map<string, {may: boolean; members: Followed; asked: number}>()
  const ask = async (roomId: string) => {
    const room = rooms.get(roomId)
    if (!room) return
    const mine = ++room.asked
    try {
      const {can_redact_others: may} = await rpc.members.permissions({room_id: roomId})
      if (rooms.get(roomId) !== room || room.asked !== mine || room.may === may) return
      room.may = may
      void changed()
    } catch (error) {
      console.warn('What you may do in the room isn’t known', error)
    }
  }
  const leave = (roomId: string) => {
    rooms.get(roomId)?.members.stop()
    rooms.delete(roomId)
  }
  onGap(roomId => void ask(roomId))
  onDispose(engine.onEvent(event => { if (event.type === 'sync_status' && event.state === 'live') rooms.forEach((_, roomId) => void ask(roomId)) }))
  onDispose(() => rooms.forEach((_, roomId) => leave(roomId)))
  return {
    follow: (roomId: string) => {
      if (rooms.has(roomId)) return
      // A new role is a change to a member.
      const members = follow(engine, () => rpc.members.subscribe({room_id: roomId}), () => void ask(roomId), () => void ask(roomId))
      members.started.catch(error => console.warn('Changes to roles aren’t followed', error))
      rooms.set(roomId, {may: false, members, asked: 0})
      void ask(roomId)
    },
    leave,
    mayDeleteOthers: (roomId: string) => rooms.get(roomId)?.may ?? false,
  }
}
