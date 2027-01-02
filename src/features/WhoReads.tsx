import type {RoomSummary} from '@/chat/api'
import {Theirs} from './extensions/Shown'
import {useRoomNames} from './roomNames'

/** In short, for a chat that's named already. */
export const readers = (encrypted: boolean | null, isForClaude = false): string => {
  if (encrypted) return 'Everyone there can read it.'
  const all = isForClaude ? 'everyone there, its server and Claude' : 'everyone there and its server'
  return encrypted === null ? `achat doesn’t know yet whether it’s encrypted. If it isn’t, ${all} can read it.` : `It isn’t encrypted: ${all} can read it.`
}
/** Said above exactly what will be sent, before it is. `what` is all of that, `isForClaude` if it's in there and reads what isn't encrypted. Somebody chose the
 *  room's name, so it may not change how the rest reads. */
export const WhoReads = ({room: {id, encrypted}, what = 'This', isForClaude = false}: {room: Pick<RoomSummary, 'id' | 'encrypted'>; what?: string; isForClaude?: boolean}) => {
  const {nameOf} = useRoomNames()
  return <>{what} is sent to “<bdi><Theirs text={nameOf(id)} /></bdi>”, and nothing else. {readers(encrypted, isForClaude)}</>
}
