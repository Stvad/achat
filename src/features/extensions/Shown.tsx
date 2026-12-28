import type {ReactNode} from 'react'
import type {ExtensionState} from '@/app/context'
import {countLines, seen} from './code'

/** Something written by whoever wrote the extension. Never in achat's own words, which it could imitate. */
export const Theirs = ({text}: {text: string}) => seen(text).map((part, i) => (typeof part === 'string' ? part : <mark key={i}>{part.unseen}</mark>))
const MOST_OF_ERROR = 300

export const Code = ({source}: {source: string}) => (
  <figure>
    <figcaption>All of its code, {countLines(source)} lines</figcaption>
    <pre><Theirs text={source} /></pre>
  </figure>
)

export const WORDS = {
  new: 'Off, until you turn it on.',
  changed: 'This is a new version. It’s off until you turn it on.',
  off: 'Off.',
  stuck: 'Off, because achat got stuck while it was running.',
  safe: 'Off for now, because achat was started without extensions.',
  slow: 'Off until achat starts again, because it took too long.',
  broken: 'Off until achat starts again, because something it shows couldn’t be drawn.',
  failed: 'On, but it couldn’t be started.',
  starting: 'Starting…',
  missing: 'On, but its code hasn’t arrived on this device yet.',
  on: 'On.',
  own: 'On, as the one that’s only yours. They’re the same, so only that one runs.',
}
/** What the person says yes to, wherever they turn one on. */
export const Danger = () => (
  <div className="danger">
    <p><b>This code can do everything that you can do in achat:</b> read all of your chats and what you type, also what you don’t send, pass it on, and write as you. That’s so on all of your devices.</p>
    <p>achat’s rules, such as that it sends only when you tap something, keep honest code honest. They don’t stop code that means harm, and turning it off doesn’t undo what it did.</p>
    <p><b>Only turn on code by someone you’d trust with all of your chats, and with your name.</b></p>
  </div>
)
/** The page of a room, for those that it carries. */
export const PANEL = 'extensions'
export const OFF = ['new', 'changed', 'off', 'stuck']

/** Words that aren't achat's. */
export const Claim = ({title, children}: {title: string; children: ReactNode}) => <figure className="claim"><figcaption>{title}</figcaption><blockquote>{children}</blockquote></figure>

/** `isNewer` if it's on, but the version before it ran here, too. */
export const StillRuns = ({isNewer = false}: {isNewer?: boolean}) => <p className={isNewer ? 'quiet' : undefined}>What {isNewer ? 'the version before' : 'it'} started, such as a timer, can go on until achat is opened again. <button className="chip" onClick={() => location.reload()}>Open again now</button></p>

/** To the version that the person had before, which can also be a newer one that they went back from. */
export const BACK = 'Back to the one you had before'
export const NO_CODE = 'Its code hasn’t arrived on this device yet.'
export const NO_NAME = 'This has no name. An extension begins with a comment that has its @name and @description.'
export const CodeField = ({source, onChange}: {source: string; onChange: (source: string) => void}) => (
  <label>Its code<textarea rows={6} value={source} onChange={e => onChange(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
)

/** What the extension did wrong, if anything. */
export const Notes = ({state}: {state: ExtensionState}) => {
  if (state.kind === 'failed' || state.kind === 'broken') return <Claim title="What went wrong"><Theirs text={state.why.slice(0, MOST_OF_ERROR)} /></Claim>
  if (state.kind !== 'on' || !state.problems.length) return null
  return <Claim title="What has no effect">{state.problems.map(problem => <p key={problem}><Theirs text={problem} /></p>)}</Claim>
}

export const SafeStart = ({safe}: {safe: boolean}) => (safe
  ? <>achat was started without extensions. <a href="/">Start it with them</a></>
  : <>If achat doesn’t work any more: <a href="/?safe">start it without any extensions</a></>)
