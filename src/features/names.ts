import {useEffect, useState} from 'react'
import {useChat} from '@/app/context'

/** Turns user ids into a list of names. For someone who left, the id has to do. */
type Names = (ids: readonly string[]) => string
const asIds: Names = ids => ids.join(', ')

/** Null until they're known. The first time in a room, that can take the server more than a second. */
export const useKnownNames = (roomId: string, {wanted = true} = {}): Names | null => {
  const chat = useChat()
  const [names, setNames] = useState<Names | null>(null)
  useEffect(() => {
    if (!wanted) return
    chat.people.inRoom(roomId).then(people => {
      const known = new Map(people.map(({id, name, me}) => [id, me ? 'You' : name]))
      setNames(() => (ids: readonly string[]) => ids.map(id => known.get(id) ?? id).join(', '))
    }, () => setNames((known: Names | null) => known ?? asIds))
  }, [chat, roomId, wanted])
  return names
}

/** Gives ids until the names are known. */
export const useNames = (roomId: string, {wanted = true} = {}): Names => useKnownNames(roomId, {wanted}) ?? asIds
