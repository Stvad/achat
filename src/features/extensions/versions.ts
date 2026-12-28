import type {Message, OwnExtension} from '@/chat/api'
import {isSameCode} from '../../../shared/extension'

type From = OwnExtension['from']
type Sent = Pick<Message, 'senderId' | 'mine' | 'sentAt' | 'edited'>
/** What a message's code is to one with the same name that the person has. `changed`: they have it, with changes of their own.
 *  `another`: it's from somebody else, so nothing says that it's a version of the same. */
export type Standing = 'same' | 'changed' | 'older' | 'newer' | 'another'

/** `have` is the code that the person has, or null if it isn't on this device. Only for what's said below the message: the
 *  server says when it was sent. */
export const standingOf = (source: string, {senderId, mine, sentAt, edited}: Sent, {from}: Pick<OwnExtension, 'from'>, have: string | null): Standing => {
  if (have !== null && isSameCode(have, source)) return 'same'
  if (from && !mine && from.id !== senderId) return 'another'
  if (from?.sentAt === undefined || sentAt > from.sentAt) return 'newer'
  if (sentAt < from.sentAt) return 'older'
  return from.isChanged && !edited ? 'changed' : 'newer'
}

/** Whether a new version is surely from whom the one before is surely from. Anybody can give theirs the same name. */
export const isFromSame = (before: From, now: From): boolean => !!before && !!now && before.isSure && now.isSure && before.id === now.id
