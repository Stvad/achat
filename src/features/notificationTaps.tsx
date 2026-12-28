// What the last taps on notifications led to, as the service worker noted it (public/sw/tap.js). For whoever wants to say why one did nothing.
import {useState} from 'react'
import {openKept} from './messagePush'
import {useAttempt} from './useAttempt'
import './notificationTaps.css'

interface Step {
  did: 'focus' | 'open'
  /** `done`, or the name of the browser's error. Missing if it never answered. */
  ended?: string
  ms?: number
}
export interface NotedTap {
  at: number
  agent: string
  windows: {visible: boolean; focused: boolean; frozen: boolean}[]
  /** How long the browser took to say which windows there were, in milliseconds. */
  looked: number
  tried: Step[]
  /** Whether achat was on the screen in the end. Null while that isn't known. */
  up: boolean | null
  ms?: number
}

/** The newest first. */
const readTaps = async (): Promise<NotedTap[]> => {
  const taps = await (await openKept()).match('/taps').then(kept => kept?.json()) as NotedTap[] | undefined
  return (taps ?? []).reverse()
}

const seconds = (ms = 0) => `${(ms / 1000).toFixed(1)}\u00A0s`
const outcomeOf = ({up, ms, windows}: NotedTap): string =>
  (up === null ? 'the browser stopped before it was clear' : windows.some(({visible}) => visible) ? 'the browser said that achat was already on the screen' : up ? `achat came up after ${seconds(ms)}` : 'achat didn’t come up')

const TRIED = {focus: 'Bringing up the window', open: 'Opening a window'}
const windowText = ({visible, focused, frozen}: NotedTap['windows'][number]) => [visible ? 'visible' : 'in the background', focused && 'focused', frozen && 'frozen'].filter(Boolean).join(', ')
const detailsOf = ({windows, looked, tried}: NotedTap): string => [
  `Windows after ${looked} ms: ${windows.map(windowText).join('; ') || 'none'}`,
  ...tried.map(({did, ended, ms}) => `${TRIED[did]}: ${ended === undefined ? 'no answer' : `${ended} after ${ms} ms`}`),
].join('. ')

const timeOf = ({at}: NotedTap) => new Date(at).toLocaleString()
/** For pasting somewhere. */
const reportOf = (taps: readonly NotedTap[]): string =>
  taps.map(tap => `${timeOf(tap)}: ${outcomeOf(tap)}. ${detailsOf(tap)}. ${tap.agent}`).join('\n')

export const LastTaps = () => {
  const [taps, setTaps] = useState<NotedTap[]>()
  const [copied, setCopied] = useState(false)
  const {error, attempt} = useAttempt()
  return (
    <details className="notification-taps" onToggle={({currentTarget: {open}}) => { if (open) void attempt(async () => { setCopied(false); setTaps(await readTaps()) }) }}>
      <summary>Last taps on notifications</summary>
      <p className="quiet">If a tap did nothing, this can help to find out why. It’s only on this device, and doesn’t say which chats they were about.</p>
      {taps?.length === 0 && <p>None yet.</p>}
      {!!taps?.length && <>
        <ul>{taps.map(tap => <li key={tap.at}>{timeOf(tap)}: {outcomeOf(tap)}<span className="quiet">{detailsOf(tap)}</span></li>)}</ul>
        <button className="secondary" onClick={() => void attempt(async () => { await navigator.clipboard.writeText(reportOf(taps)); setCopied(true) })}>{copied ? 'Copied' : 'Copy'}</button>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
    </details>
  )
}
