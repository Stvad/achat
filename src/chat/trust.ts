import type {MessageShieldView} from '@/engine/generated/protocol'
import type {TrustIssue} from './api'
import type {ChatCore} from './core'

export const NOT_ENCRYPTED = 'Not encrypted'

const SHIELD_TEXT: Record<MessageShieldView['code'], string> = {
  authenticity_not_guaranteed: 'Unlocked later, so this device can’t check who wrote it',
  unknown_device: 'Sent from an unknown or deleted device',
  unsigned_device: 'Sent from a device its owner hasn’t verified',
  unverified_identity: 'You haven’t verified this person',
  verification_violation: 'The sender’s identity changed since you verified it',
  mismatched_sender: 'The sender doesn’t match the device that encrypted this',
  sent_in_clear: NOT_ENCRYPTED,
}

/** What the sign for a key that came later says once it's tapped, after its text above. The key came from the backup, or
 *  from whoever invited you. */
export const ABOUT_SIGN = 'Most messages from before you signed in here say this. On a newer one, ask the person if it matters.'

export const toTrustIssue = (shield: MessageShieldView | null): TrustIssue | null => {
  // Nearly everyone is unverified, so saying it on every message would hide what matters.
  if (!shield || shield.code === 'unverified_identity') return null
  const text = SHIELD_TEXT[shield.code]
  // True of all history on a new device, so spelling it out on each message would only be noise.
  if (shield.code === 'authenticity_not_guaranteed') return {text, level: 'sign'}
  return {text, level: shield.critical ? 'warning' : 'note'}
}

export const UNCHECKED: TrustIssue = {text: 'Couldn’t check who sent this', level: 'warning'}

const CODES: Record<string, MessageShieldView['code']> = {
  UnverifiedIdentity: 'unverified_identity',
  VerificationViolation: 'verification_violation',
  UnsignedDevice: 'unsigned_device',
  MismatchedSender: 'mismatched_sender',
  MissingDevice: 'unknown_device',
  InsecureSource: 'authenticity_not_guaranteed',
}

/** The same for an event looked up by itself, for which the engine only gives the raw details of its encryption.
 *  `strict` is for what matters more than a message: it also says that you haven't verified the sender. */
export const trustIssueOfSource = ({encrypted, encryption}: {encrypted: boolean; encryption: string | null}, {strict = false} = {}): TrustIssue | null => {
  if (!encrypted) return toTrustIssue({code: 'sent_in_clear', critical: true})
  try {
    const {event, verification_state_now} = JSON.parse(encryption ?? '') as Record<string, unknown> & {event?: {verification_state?: unknown}}
    const state = (verification_state_now ?? event?.verification_state) as 'Verified' | {Unverified?: string | {None?: string}}
    if (state === 'Verified') return null
    const level = state.Unverified
    const code = CODES[typeof level === 'object' ? level.None ?? '' : level ?? '']
    if (strict && code === 'unverified_identity') return {text: SHIELD_TEXT[code], level: 'note'}
    // As severe as the engine makes them for loaded messages.
    return code ? toTrustIssue({code, critical: code !== 'authenticity_not_guaranteed'}) : UNCHECKED
  } catch {
    return UNCHECKED
  }
}
/** For an event in this room. Where nothing is encrypted, saying so about one message would mean nothing. */
export const trustIssueIn = ({rooms}: Pick<ChatCore, 'rooms'>, roomId: string, ...found: Parameters<typeof trustIssueOfSource>): TrustIssue | null =>
  (rooms().find(({room_id}) => room_id === roomId)?.encrypted === false ? null : trustIssueOfSource(...found))
