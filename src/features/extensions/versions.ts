import {dayOf, formatDate} from '@/app/dates'
import type {ExtensionAbout, ExtensionCode, Message, OwnExtension, TrustIssue} from '@/chat/api'
import {beginningOf} from '../../../shared/extension'

type From = OwnExtension['from']
type Sent = Pick<Message, 'senderId' | 'mine' | 'sentAt' | 'edited'>
/** What a message's code is to one with the same name that the person has. `changed`: they have it, with changes of their own.
 *  `unsure`: a version from the same person, but nobody knows which one is older. `another`: nothing says that it's from the same
 *  person, so it isn't called a version of theirs. */
export type Standing = 'same' | 'changed' | 'older' | 'newer' | 'unsure' | 'another'

/** `isSame` if the person surely has just this code. Only for what's said below the message: the server says when it was sent. */
export const standingOf = (isSame: boolean, {senderId, mine, sentAt, edited}: Sent, {from}: Pick<OwnExtension, 'from'>): Standing => {
  if (isSame) return 'same'
  if (!mine && from?.id !== senderId) return 'another'
  if (from?.sentAt === undefined) return 'unsure'
  if (sentAt !== from.sentAt) return sentAt > from.sentAt ? 'newer' : 'older'
  return from.isChanged && !edited ? 'changed' : 'newer'
}

const MOST_OF_NAME = 60
/** Whose code it is, for keeping it with the extension. Sure only if nobody else can have made the message. */
export const fromOf = ({id, name, isChanged = false, sentAt}: {id: string; name: string; isChanged?: boolean; sentAt?: number}, {encrypted, trustIssue, isUnverified}: {encrypted: boolean; trustIssue: TrustIssue | null; isUnverified: boolean}): NonNullable<From> =>
  ({id, name: beginningOf(name, MOST_OF_NAME), isChanged, isSure: encrypted && !trustIssue && !isUnverified, ...(sentAt !== undefined && {sentAt})})

/** Whether a new version is surely from whom the one before is surely from. Anybody can give theirs the same name. */
export const isFromSame = (before: From, now: From): boolean => !!before && !!now && before.isSure && now.isSure && before.id === now.id

/** A server can give a message any time, also one that no calendar has. */
export const isPlausible = (at: number | undefined): at is number => !!at && !Number.isNaN(Number(new Date(at)))
/** The day of its message, unless that says nothing. */
export const dayOfMessage = (from: From, at = Date.now()): string | null => (isPlausible(from?.sentAt) ? formatDate(from!.sentAt!, at) : null)
/** What to call the version before: by the day of its message, unless that says nothing. The person's own changes have no day, and the one they have can be from the
 *  same. */
export const nameOfBefore = (before: From, now: From | undefined, at = Date.now()): string => {
  if (!before || !isPlausible(before.sentAt) || before.isChanged || (now?.sentAt !== undefined && dayOf(now.sentAt) === dayOf(before.sentAt))) return 'the version you had before'
  return `the version from ${formatDate(before.sentAt, at)}`
}

/** The same for one of a conversation, as far as the messages say: whether the writer is verified has to be asked besides. `had` is
 *  the hash of the code that they had on, and `old` the message that it was from. */
export const isNextOf = (had: string, old: ExtensionAbout, now: ExtensionCode): boolean => {
  const [before, next] = [old, now].map(code => fromOf({id: code.writer.id, name: ''}, {...code, isUnverified: false}))
  return old.hash === had && now.after === old.version && isFromSame(before, next) && now.addedBy === null && now.mayStillChange && now.isAsWritten
}
