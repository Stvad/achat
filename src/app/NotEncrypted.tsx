import type {RoomSummary} from '@/chat/api'
import './trust.css'

/** Stands wherever a chat is named over what's written there. Where it's missing, people take the chat for encrypted.
 *  So it's part of the shell, and no extension can take it away. With `href` it's a link by itself, to what it means. */
export const NotEncrypted = ({room: {encrypted}, href}: {room: Pick<RoomSummary, 'encrypted'>; href?: string}) => {
  if (encrypted !== false) return null // null isn't known yet, and saying it then could be false
  return href ? <a className="not-encrypted" href={href}>Not encrypted</a> : <small className="not-encrypted">Not encrypted</small>
}
