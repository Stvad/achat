import {dayOf, formatDate, formatTime} from '@/app/dates'
import type {ExtensionAbout, ExtensionCode, OwnExtension, TrustIssue} from '@/chat/api'
import {beginningOf, isFromSame} from '../../../shared/extension'
import * as texts from './texts'

export {isFromSame}

type From = OwnExtension['from']
const MOST_OF_NAME = 60
/** Whose code it is, for keeping it with the extension. Sure only if nobody else can have made the message. */
export const fromOf = ({id, name, isChanged = false, sentAt}: {id: string; name: string; isChanged?: boolean; sentAt?: number}, {encrypted, trustIssue, isUnverified}: {encrypted: boolean; trustIssue: TrustIssue | null; isUnverified: boolean}): NonNullable<From> =>
  ({id, name: beginningOf(name, MOST_OF_NAME), isChanged, isSure: encrypted && !trustIssue && !isUnverified, ...(sentAt !== undefined && {sentAt})})

/** A server can give a message any time, also one that no calendar has. */
const isPlausible = (at: number | undefined): at is number => !!at && !Number.isNaN(Number(new Date(at)))
/** The day of its message, unless that says nothing. */
export const dayOfMessage = (from: From, at = Date.now()): string | null => (isPlausible(from?.sentAt) ? formatDate(from!.sentAt!, at) : null)
/** With the time, for telling two apart. */
export const momentOf = (sentAt: number | undefined, at = Date.now()): string | null => (isPlausible(sentAt) ? `${formatDate(sentAt, at)}, ${formatTime(sentAt)}` : null)
/** What to call the version before: by the day of its message, unless that says nothing. The person's own changes have no day, and the one they have can be from the
 *  same. */
export const nameOfBefore = (before: From, now: From | undefined, at = Date.now()): string => {
  if (!before || !isPlausible(before.sentAt) || before.isChanged || (now?.sentAt !== undefined && dayOf(now.sentAt) === dayOf(before.sentAt))) return texts.versionHadBefore
  return texts.versionFrom(formatDate(before.sentAt, at))
}

/** The same for one of a conversation, as far as the messages say: whether the writer is verified has to be asked besides. `had` is
 *  the hash of the code that they had on, and `old` the message that it was from. */
export const isNextOf = (had: string, old: ExtensionAbout, now: ExtensionCode): boolean => {
  const [before, next] = [old, now].map(code => fromOf({id: code.writer.id, name: ''}, {...code, isUnverified: false}))
  return old.hash === had && now.after === old.version && isFromSame(before, next) && now.addedBy === null && now.mayStillChange && now.isAsWritten
}
