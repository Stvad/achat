import {useChatData, useStill} from '@/app/context'

export const useRoomNames = () => {
  const rooms = useStill(useChatData(chat => chat.rooms().filter(({invited}) => !invited).map(({id, name}) => ({id, name})).sort((a, b) => a.name.localeCompare(b.name)), []))
  const isAmbiguous = (name: string) => rooms.filter(room => room.name === name).length > 1
  return {
    rooms,
    /** With the id, where the name could be another room's. */
    nameOf: (id: string) => {
      const room = rooms.find(each => each.id === id)
      return room ? isAmbiguous(room.name) ? `${room.name} (${id})` : room.name : 'a conversation you’re not in any more'
    },
  }
}
