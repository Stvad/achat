import type {RoomSummary} from '@/chat/api'
import './trust.css'

/** Stands wherever a chat is named over what's written there. Where it's missing, people take the chat for encrypted.
 *  So it's part of the shell, and no extension can take it away. With `href` it's a link by itself, to what it means. */
export const NotEncrypted = ({room: {encrypted, invited}, href}: {room: Pick<RoomSummary, 'encrypted' | 'invited'>; href?: string}) => {
  if (encrypted || (encrypted === null && invited)) return null // nobody can write there yet
  const [words, className] = encrypted === null ? ['May not be encrypted', 'trust unsure'] : ['Not encrypted', 'trust warning']
  return href ? <a className={className} href={href}>{words}</a> : <span className={className}>{words}</span>
}
