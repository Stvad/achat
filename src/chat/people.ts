import type {ChatApi} from './api'
import type {ChatCore} from './core'

export const createPeople = ({engine, userId}: ChatCore): ChatApi['people'] => ({
  me: userId,
  inRoom: async roomId => {
    const members = await engine.rpc.members.list({room_id: roomId, memberships: ['join']})
    return members
      .map(({user_id: id, display_name: name}) => ({id, name: name || id, me: id === userId}))
      .sort((a, b) => a.name.localeCompare(b.name))
  },
})
