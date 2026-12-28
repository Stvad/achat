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
  /** Whether achat was on the screen in the end. Null while that isn't known. */
  up: boolean | null
  ms?: number
}

const readTaps = async () => ({notes: await (await openKept()).match('/taps').then(kept => kept?.json()) as NotedTap[] | undefined ?? []})

const seconds = (ms = 0) => `${(ms / 1000).toFixed(1)}\u00A0s`
const outcomeOf = ({up, ms, windows}: NotedTap): string =>
  (up === null ? 'the browser stopped before it was clear' : windows.some(({visible}) => visible) ? 'the browser said that achat was already on the screen' : up ? `achat came up after ${seconds(ms)}` : 'achat didn’t come up')

const TRIED = {focus: 'Bringing up the window', open: 'Opening a window'}
const detailsOf = ({windows, looked, tried}: NotedTap): string => [
  `Windows after ${looked} ms: ${windowsText(windows)}`,
  ...tried.map(({did, ended, ms}) => `${TRIED[did]}: ${ended === undefined ? 'no answer' : `${ended} after ${ms} ms`}`),
].join('. ')

export const LastTaps = () => (
  <NotificationNotes title="Last taps on notifications" about="If a tap did nothing, this can help to find out why." read={readTaps} outcomeOf={outcomeOf} detailsOf={detailsOf} />
)
