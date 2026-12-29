// Why the last notifications came without the text of their message, as the service worker noted it (public/sw/texts.js).
import {NotificationNotes, windowsText, type Note} from './notificationNotes'
import {openKept} from './messagePush'

export interface MissingText extends Note {
  why: 'no key' | 'not sure' | 'slow' | 'left out' | 'only ids' | 'not encrypted' | 'no words' | 'error'
  /** The name of the error. */
  error?: string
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
  /** If it would have taken the login of an achat in the background (public/sw/hears.js): what that said, and after how long. Without `ms` it didn't hear.
   *  The rest is as in src/app/hears.ts. */
  asked?: {ms?: number; hidden?: number; frozen?: number; isBusy?: boolean; started?: number}
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}\u00A0s`
const WHY: Record<MissingText['why'], (text: MissingText) => string> = {
  'no key': ({windows}) => (windows?.length ? 'achat was open, but didn’t have the key in time' : 'the key wasn’t on this device yet'),
  'not sure': () => 'the key was here, but it isn’t sure whose it is. That’s normal for a while after signing in',
  slow: () => 'reading it took more than a second',
  'left out': () => 'the message was too long to send along',
  'only ids': () => 'the server sent only that something came',
  'not encrypted': () => 'it wasn’t encrypted, and achat shows that only where it’s expected',
  'no words': () => 'achat has no words for this kind of message',
  error: ({error}) => `it couldn’t be read (${error ?? 'unknown error'})`,
}
const FETCHED: Record<string, string> = {
  'not there': 'the server didn’t have it either', 'too many': 'too much was waiting on the server', 'not sure': 'it isn’t sure whose it is', 'no words': 'achat has no words for this kind of message',
  'achat is open': 'achat was open, and its login couldn’t be used beside it', 'signed out': 'nobody is signed in', 'not renewed': 'the login couldn’t be renewed, and was left as it was', 'achat first': 'achat has to renew the login itself first, which it does when it’s open',
  'not these keys': 'the keys here are of another login',
  'switched off': 'it’s switched off for now', 'no connection': 'no connection', 'too slow': 'it took too long', server: 'the server refused',
}
const fetchedText = ({why, ms, isRenewed}: NonNullable<MissingText['fetched']>) =>
  `Getting the key: ${why === undefined ? 'done' : FETCHED[why] ?? why}, ${seconds(ms)}${isRenewed ? ', login renewed' : ''}`
const lasting = (ms: number) => (ms < 60_000 ? seconds(ms) : `${Math.round(ms / 60_000)}\u00A0min`)
const askedText = ({ms, hidden, frozen, isBusy, started}: NonNullable<MissingText['asked']>) => `It would have taken achat’s own login. achat ${ms === undefined ? 'didn’t hear that' : [
  `heard that after ${ms}\u00A0ms`, hidden === undefined ? 'on the screen again' : `in the background for ${lasting(hidden)}`, frozen !== undefined && `asleep for ${lasting(frozen)}`,
  isBusy && 'in the middle of something', started !== undefined && `had taken ${seconds(started)} to start`,
].filter(Boolean).join(', ')}`
const LATER = {found: (ms: number) => `Could be read after ${seconds(ms)}`, never: 'Still not readable 10 seconds later'}
const detailsOf = ({windows, looked, ms, later, isFilled, fetched, asked}: MissingText): string => [
  `Windows: ${windowsText(windows)}`, looked !== undefined && `Looked for the key after ${looked} ms`, `Shown after ${ms} ms`,
  fetched && fetchedText(fetched), asked && askedText(asked), later === null ? LATER.never : later !== undefined && !isFilled && `${LATER.found(later)}${isFilled === false ? ', when the notification was gone' : ''}`,
].filter(Boolean).join('. ')
/** Another version of achat may have noted something that this one doesn't know. */
const outcomeOf = (text: MissingText): string =>
  (text.isFilled && text.later ? `the text came after ${seconds(text.later)}` : WHY[text.why]?.(text) ?? text.why)

const readTexts = async () => {
  const kept = await (await openKept()).match('/texts').then(all => all?.json()) as {since: number; shown: number; filled?: number; asked?: number; heard?: number; notes: MissingText[]} | undefined
  return {
    notes: kept?.notes ?? [],
    summary: kept && `Encrypted messages that came with their text since ${new Date(kept.since).toLocaleDateString()}: ${kept.shown}${kept.filled ? `, and ${kept.filled} a moment later` : ''}${kept.asked ? `. For ${kept.asked} it would have taken the login of achat in the background, which heard that ${kept.heard ?? 0} times` : ''}`,
  }
}

export const MissingTexts = () => (
  <NotificationNotes title="Notifications without the text" about="If one says only “New message”, this can help to find out why." read={readTexts} outcomeOf={outcomeOf} detailsOf={detailsOf} />
)
