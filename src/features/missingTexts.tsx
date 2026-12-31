// Why the last notifications came without the text of their message, as the service worker noted it (public/sw/texts.js).
import {NotificationNotes, windowsText, type Note} from './notificationNotes'
import {openKept} from './messagePush'

export interface MissingText extends Note {
  why: 'no key' | 'not sure' | 'slow' | 'left out' | 'only ids' | 'not encrypted' | 'no words' | 'error'
  /** The name of the error. */
  error?: string
  /** Why it isn't sure whose key it is (`doubtAbout` in public/sw/decrypt.js). */
  doubt?: string
  /** After how long the key was looked for the first time, and after how long the notification was there, in milliseconds. */
  looked?: number
  ms: number
  /** When the text could have been read after all, if achat was open or reading was slow. Null if it couldn't for ten seconds, and missing
   *  if that isn't known. */
  later?: number | null
  /** Whether it's in the notification now. */
  isFilled?: boolean
  /** What became of getting the key from the server (public/sw/fetchKey.js), how long that took, and whether the login had to be renewed.
   *  Without a reason it was there. */
  fetched?: {why?: string; ms: number; isRenewed: boolean}
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}\u00A0s`
const DOUBTS: Record<string, string> = {
  'nobody knows': 'not from whom it came. That’s normal for a while after signing in, when keys come from the backup',
  'not signed': 'the sender hasn’t confirmed the device that it’s from',
  changed: 'the sender has another identity than the one that was verified',
  'same server': 'it’s another account’s, on the sender’s server. A bridge does that. If it’s yours, confirm its bot in Settings, under “Invitations from your own server”',
  'bridge changed': 'it’s from your bridge’s bot, which has another key than the one that was confirmed',
  'not the friend': 'it’s your bridge’s, and the message isn’t from the person this chat is with',
  'has own keys': 'it’s your bridge’s, and the sender may have keys of their own',
  'not theirs': 'it’s somebody else’s, not the sender’s',
  'another room': 'it’s for another chat',
}
const WHY: Record<MissingText['why'], (text: MissingText) => string> = {
  'no key': ({windows}) => (windows?.length ? 'achat was open, but didn’t have the key in time' : 'the key wasn’t on this device yet'),
  'not sure': ({doubt = ''}) => `the key was here, but ${DOUBTS[doubt] ?? 'it isn’t sure whose it is. That’s normal for a while after signing in'}`,
  slow: () => 'reading it took more than a second',
  'left out': () => 'the message was too long to send along',
  'only ids': () => 'the server sent only that something came',
  'not encrypted': () => 'it wasn’t encrypted, and achat shows that only where it’s expected',
  'no words': () => 'achat has no words for this kind of message',
  error: ({error}) => `it couldn’t be read (${error ?? 'unknown error'})`,
}
const FETCHED: Record<string, string> = {
  'not there': 'the server didn’t have it either', 'only achat': 'the sender sent something that only achat itself can open, which may be the key', 'too many': 'too much was waiting on the server', 'not sure': 'it isn’t sure whose it is', 'no words': 'achat has no words for this kind of message',
  'achat is open': 'achat was open, and its login couldn’t be used beside it', 'signed out': 'nobody is signed in', 'not renewed': 'the login couldn’t be renewed, and was left as it was', 'achat first': 'achat has to renew the login itself first, which it does when it’s open',
  'not these keys': 'the keys here are of another login',
  'switched off': 'it’s switched off for now', 'no connection': 'no connection', 'too slow': 'it took too long', server: 'the server refused',
}
const fetchedText = ({why, ms, isRenewed}: NonNullable<MissingText['fetched']>) =>
  `Getting the key: ${why === undefined ? 'done' : FETCHED[why] ?? why}, ${seconds(ms)}${isRenewed ? ', login renewed' : ''}`
const LATER = {found: (ms: number) => `Could be read after ${seconds(ms)}`, never: 'Still not readable 10 seconds later'}
const detailsOf = ({windows, looked, ms, later, isFilled, fetched}: MissingText): string => [
  `Windows: ${windowsText(windows)}`, looked !== undefined && `Looked for the key after ${looked} ms`, `Shown after ${ms} ms`,
  fetched && fetchedText(fetched), later === null ? LATER.never : later !== undefined && !isFilled && `${LATER.found(later)}${isFilled === false ? ', when the notification was gone' : ''}`,
].filter(Boolean).join('. ')
/** Another version of achat may have noted something that this one doesn't know. */
const outcomeOf = (text: MissingText): string =>
  (text.isFilled && text.later ? `the text came after ${seconds(text.later)}` : WHY[text.why]?.(text) ?? text.why)

const readTexts = async () => {
  const kept = await (await openKept()).match('/texts').then(all => all?.json()) as {since: number; shown: number; filled?: number; notes: MissingText[]} | undefined
  return {
    notes: kept?.notes ?? [],
    summary: kept && `Encrypted messages that came with their text since ${new Date(kept.since).toLocaleDateString()}: ${kept.shown}${kept.filled ? `, and ${kept.filled} a moment later` : ''}`,
  }
}

export const MissingTexts = () => (
  <NotificationNotes title="Notifications without the text" about="If one says only “New message”, this can help to find out why." read={readTexts} outcomeOf={outcomeOf} detailsOf={detailsOf} />
)
