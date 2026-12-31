// What the last taps on notifications led to, as the service worker noted it (public/sw/tap.js). For whoever wants to say why one did nothing.
import {NotificationNotes, windowsText, type Note} from './notificationNotes'
import {openKept} from './messagePush'
import {aboutNotesKeeper} from './notesKeeper'
import {isApple} from './pushTrouble'

interface Step {
  did: 'focus' | 'open'
  /** `done`, or the name of the browser's error. Missing if it never answered. */
  ended?: string
  ms?: number
}
interface Page { visible?: number; heard?: number; drawn?: number; elsewhere?: number; onWay?: number; there?: number; mayBeOld?: true }
export interface NotedTap extends Required<Note> {
  /** How long the browser took to say which windows there were, in milliseconds. */
  looked: number
  tried: Step[]
  /** For each window, after how many milliseconds the browser called it visible, and its page had drawn something, was in another conversation
   *  than the tap was for, went to that one, and showed it. Missing in older notes. */
  pages?: Page[]
  /** Whether achat was on the screen in the end. Null while that isn't known. */
  up: boolean | null
  ms?: number
}

const readTaps = async () => ({notes: await (await openKept()).match('/taps').then(kept => kept?.json()) as NotedTap[] | undefined ?? []})

const seconds = (ms = 0) => `${(ms / 1000).toFixed(1)}\u00A0s`
const cameUp = ({ms, windows, tried, pages}: NotedTap): string => {
  if (!windows.some(({visible}) => visible) || tried.some(({did}) => did === 'open')) return `achat came up after ${seconds(ms)}`
  return pages?.some(({drawn}) => drawn !== undefined) ? 'achat was on the screen' : 'the browser said that achat was already on the screen'
}
/** Nothing if no page could say so. */
const whereIn = ({pages = []}: NotedTap): string => {
  const drew = pages.filter(({drawn}) => drawn !== undefined)
  if (!drew.length) return ''
  if (drew.some(({there}) => there !== undefined)) return ', in the right chat'
  return drew.some(({onWay}) => onWay !== undefined) ? ', but couldn’t show the right chat' : ', but not in the right chat'
}
const outcomeOf = (tap: NotedTap): string =>
  (tap.up === null ? 'the browser stopped before it was clear' : tap.up ? cameUp(tap) + whereIn(tap) : 'achat didn’t come up')

const TRIED = {focus: 'Bringing up the window', open: 'Opening a window'}
const saidBy = ({visible, heard, drawn, elsewhere, there, mayBeOld}: Page) => {
  const page = visible === undefined ? 'Not visible for the browser, and the page' : `Visible for the browser after ${visible} ms, and the page`
  if (heard === undefined) return `${page} ${mayBeOld ? 'was an older one or still starting' : 'didn’t answer'}`
  if (drawn === undefined) return `${page} answered after ${heard} ms and drew nothing`
  return [
    `${page} answered after ${heard} ms and had drawn after ${drawn} ms`,
    elsewhere !== undefined && 'at first in another chat', there !== undefined && `in the right chat after ${there} ms`,
  ].filter(Boolean).join(', ')
}
const detailsOf = ({windows, looked, tried, pages = []}: NotedTap): string => [
  `Windows after ${looked} ms: ${windowsText(windows)}`,
  ...tried.map(({did, ended, ms}) => `${TRIED[did]}: ${ended === undefined ? 'no answer' : `${ended} after ${ms} ms`}`),
  ...pages.map(saidBy),
].join('. ')

/** With an address in the notification (`addressFor` in public/sw.js), the system opens the chat, and achat hears of no tap. */
const NONE_ON_APPLE = 'None. On iPhones and iPads from iOS 18.4 on, the system itself usually opens the chat, and doesn’t tell achat of the tap.'

export const LastTaps = () => (
  <NotificationNotes title="Last taps on notifications" about="If a tap did nothing, this can help to find out why." read={readTaps} aboutKeeper={aboutNotesKeeper} none={isApple() ? NONE_ON_APPLE : undefined} outcomeOf={outcomeOf} detailsOf={detailsOf} />
)
