import type {RoomListItemView, SpaceHierarchyRoomView} from '@/engine/generated/protocol'
import type {ChatApi, SpaceRoom} from './api'
import type {ChatCore} from './core'
import {levelFor} from './levels'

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

/** A space is only a list, so it could go on for ever. */
const PAGES = 10

export const createSpaces = ({engine: {rpc}, rooms}: ChatCore): ChatApi['spaces'] => {
  const spaces = (state: RoomListItemView['state']) => rooms().filter(room => room.room_kind === 'space' && room.state === state)
  const isIn = (id: string, state: RoomListItemView['state']) => rooms().some(room => room.room_id === id && room.state === state)
  const mayEnter = ({join_rule: rule, allowed_room_ids: allowed}: SpaceHierarchyRoomView) =>
    rule === 'public' || (rule.includes('restricted') && allowed.some(id => isIn(id, 'joined')))
  return {
    list: () => {
      const joined = spaces('joined')
      if (!joined.length) return []
      const byId = new Map(rooms().map(room => [room.room_id, room]))
      return joined.map(space => ({
        id: space.room_id, name: space.display_name, topic: space.topic_preview ?? '', picture: space.display_avatar_url, roomIds: roomsUnder(space.room_id, byId),
      })).sort((a, b) => a.name.localeCompare(b.name))
    },
    invitations: () => spaces('invited').map(({room_id: id, display_name: name}) => ({id, name})),
    create: ({name, people}) => rpc.rooms.create({name, kind: 'space', invite: [...people], public: false, encrypted: false, federate: true}),
    roomsIn: async spaceId => {
      const found = new Map<string, SpaceHierarchyRoomView>()
      let from: string | null = null
      for (let page = 0; page < PAGES; page++) {
        const {rooms: more, next_batch}: {rooms: SpaceHierarchyRoomView[]; next_batch: string | null} = await rpc.spaces.hierarchy({space_id: spaceId, from})
        more.forEach(room => found.set(room.room_id, room))
        from = next_batch
        if (!from) break
      }
      // The server leaves out what it may not tell. Those we're in are known here.
      const own = new Map(rooms().filter(({state}) => state === 'joined').map(room => [room.room_id, room]))
      // One or the other: what the device knows can be from before a change, so together they'd show a removed room.
      const children = (found.get(spaceId)?.children ?? own.get(spaceId)?.space_children ?? []).map(({room_id, via}) => [room_id, via] as const)
      return children.map(([id, via]): SpaceRoom => {
        const [there, here] = [found.get(id), own.get(id)]
        return {
          id, via, name: here?.display_name ?? there?.name ?? there?.canonical_alias ?? id, picture: here?.display_avatar_url ?? there?.avatar_url ?? null,
          people: there?.num_joined_members ?? null, space: (here ?? there)?.room_kind === 'space', access: here ? 'joined' : isIn(id, 'invited') || (there && mayEnter(there)) ? 'open' : 'maybe',
        }
      })
    },
    allowed: async spaceId => {
      const [permissions, levels] = await Promise.all([rpc.members.permissions({room_id: spaceId}), rpc.members.powerLevels({room_id: spaceId})])
      return {rooms: permissions.can_manage_children, invite: permissions.can_invite, change: permissions.own_power_level >= levelFor('m.room.name', levels)}
    },
    add: async (spaceId, roomId) => { await rpc.spaces.add({space_id: spaceId, room_id: roomId}) },
    remove: async (spaceId, roomId) => { await rpc.spaces.remove({space_id: spaceId, room_id: roomId}) },
  }
}
