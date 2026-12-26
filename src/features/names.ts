import {useEffect, useState} from 'react'
import {useChat} from '@/app/context'

const NOBODY: ReadonlyMap<string, string> = new Map()

/** Turns user ids into a list of names. Until the names are known, or for someone who left, the id has to do. */
export const useNames = (roomId: string, {wanted = true} = {}): (ids: readonly string[]) => string => {
  const chat = useChat()
  const [names, setNames] = useState(NOBODY)
  useEffect(() => {
    if (wanted) chat.people.inRoom(roomId).then(people => setNames(new Map(people.map(({id, name, me}) => [id, me ? 'You' : /^\s*you\s*$/i.test(name) ? `${name} (${id})` : name]))), () => {}) // Ids will do.
  }, [chat, roomId, wanted])
  return ids => ids.map(id => names.get(id) ?? id).join(', ')
}
