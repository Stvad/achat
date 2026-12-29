// What the last taps on notifications led to, as the service worker noted it (public/sw/tap.js). For whoever wants to say why one did nothing.
import {NotificationNotes, windowsText, type Note} from './notificationNotes'
import {openKept} from './messagePush'

interface Step {
  did: 'focus' | 'open'
  /** `done`, or the name of the browser's error. Missing if it never answered. */
  ended?: string
  ms?: number
}
export interface NotedTap extends Required<Note> {
  /** How long the browser took to say which windows there were, in milliseconds. */
  looked: number
  tried: Step[]
  /** For each window, after how many milliseconds the browser called it visible, and what its page said. Missing in older notes. */
  pages?: {visible?: number; heard?: number; drawn?: number; mayBeOld?: true}[]
  /** Whether achat was on the screen in the end. Null while that isn't known. */
  up: boolean | null
  ms?: number
}

const readTaps = async () => ({notes: await (await openKept()).match('/taps').then(kept => kept?.json()) as NotedTap[] | undefined ?? []})

const seconds = (ms = 0) => `${(ms / 1000).toFixed(1)}\u00A0s`
const outcomeOf = ({up, ms, windows, tried, pages}: NotedTap): string => {
  if (up === null) return 'the browser stopped before it was clear'
  if (!up) return 'achat didn’t come up'
  if (!windows.some(({visible}) => visible) || tried.some(({did}) => did === 'open')) return `achat came up after ${seconds(ms)}`
  return pages?.some(({drawn}) => drawn !== undefined) ? 'achat was on the screen' : 'the browser said that achat was already on the screen'
}

const TRIED = {focus: 'Bringing up the window', open: 'Opening a window'}
const saidBy = ({visible, heard, drawn, mayBeOld}: NonNullable<NotedTap['pages']>[number]) => [
  visible === undefined ? 'Not visible for the browser, and the page' : `Visible for the browser after ${visible} ms, and the page`,
  heard === undefined ? (mayBeOld ? 'was an older one or still starting' : 'didn’t answer') : `answered after ${heard} ms and ${drawn === undefined ? 'drew nothing' : `had drawn after ${drawn} ms`}`,
].join(' ')
const detailsOf = ({windows, looked, tried, pages = []}: NotedTap): string => [
  `Windows after ${looked} ms: ${windowsText(windows)}`,
  ...tried.map(({did, ended, ms}) => `${TRIED[did]}: ${ended === undefined ? 'no answer' : `${ended} after ${ms} ms`}`),
  ...pages.map(saidBy),
].join('. ')

export const LastTaps = () => (
  <NotificationNotes title="Last taps on notifications" about="If a tap did nothing, this can help to find out why." read={readTaps} outcomeOf={outcomeOf} detailsOf={detailsOf} />
)
