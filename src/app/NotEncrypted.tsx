import type {RoomSummary} from '@/chat/api'
import {NOT_ENCRYPTED} from '@/chat/trust'
import {WarningWords} from './WarningWords'
import './trust.css'

/** Stands wherever a chat is named over what's written there. Where it's missing, people take the chat for encrypted.
 *  So it's part of the shell, and no extension can take it away. With `href` it's a link by itself, to what it means. */
export const NotEncrypted = ({room: {encrypted, invited}, href}: {room: Pick<RoomSummary, 'encrypted' | 'invited'>; href?: string}) => {
  if (encrypted || (encrypted === null && invited)) return null // nobody can write there yet
  const [words, className] = encrypted === null ? ['May not be encrypted', 'trust unsure'] : [NOT_ENCRYPTED, 'trust warning']
  const said = <WarningWords text={words} />
  return href ? <a className={className} href={href}><span>{said}</span></a> : <span className={className}>{said}</span>
}
