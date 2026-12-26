import type {RoomListItemView} from '@/engine/generated/protocol'
import type {ChatApi} from './api'
import type {ChatCore} from './core'

/** Every room under a space, those in spaces within it included. Spaces can contain each other. */
export const roomsUnder = (spaceId: string, rooms: ReadonlyMap<string, RoomListItemView>): Set<string> => {
  const found = new Set<string>()
  const waiting = [spaceId]
  for (let id = waiting.pop(); id; id = waiting.pop())
    for (const {room_id: child} of rooms.get(id)?.space_children ?? []) {
      if (found.has(child)) continue
      found.add(child)
      waiting.push(child)
    }
  return found
}

export const createSpaces = ({rooms}: ChatCore): ChatApi['spaces'] => ({
  list: () => {
    const spaces = rooms().filter(({room_kind, state}) => room_kind === 'space' && state === 'joined')
    if (!spaces.length) return []
    const byId = new Map(rooms().map(room => [room.room_id, room]))
    return spaces.map(space => ({id: space.room_id, name: space.display_name, roomIds: roomsUnder(space.room_id, byId)}))
      .sort((a, b) => a.name.localeCompare(b.name))
  },
})
