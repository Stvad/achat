// A list in Settings of what was noted on this device, such as by the service worker about notifications (public/sw/notes.js), to be copied for whoever looks into it.
import {useState} from 'react'
import {useAttempt} from './useAttempt'
import './notificationNotes.css'

export interface Note {
  at: number
  agent: string
  /** Missing if the browser didn't say. */
  windows?: {visible: boolean; focused: boolean; frozen: boolean}[]
}

export const windowsText = (windows: Note['windows']): string =>
  !windows ? 'unknown' : windows.map(({visible, focused, frozen}) => [visible ? 'visible' : 'in the background', focused && 'focused', frozen && 'frozen'].filter(Boolean).join(', ')).join('; ') || 'none'

/** To the minute: in what's copied, the second would say more about which message it was. */
const timeOf = ({at}: Note) => new Date(at).toLocaleString([], {dateStyle: 'short', timeStyle: 'short'})

interface Kept<N> {
  /** The newest last. */
  notes: N[]
  /** What there is to say about all of them. */
  summary?: string
}
export const NotificationNotes = <N extends Note>({title, about, none = 'None yet.', read, aboutKeeper, outcomeOf, detailsOf}: {
  title: string; about: string; none?: string; read: () => Promise<Kept<N>>;
  /** What there is to say about whoever notes these. It can take a while, so it comes after them. */
  aboutKeeper?: () => Promise<string | undefined>;
  outcomeOf: (note: N) => string; detailsOf: (note: N) => string
}) => {
  const [kept, setKept] = useState<Kept<N>>()
  const [keeper, setKeeper] = useState<string>()
  const [copied, setCopied] = useState(false)
  const {error, attempt} = useAttempt()
  const notes = kept?.notes.toReversed()
  /** For pasting somewhere. */
  const report = () => [kept?.summary, keeper, ...(notes ?? []).map(note => `${timeOf(note)}: ${outcomeOf(note)}. ${detailsOf(note)}. ${note.agent}`)].filter(Boolean).join('\n')
  return (
    <details className="notification-notes" onToggle={({currentTarget: {open}}) => { if (open) void attempt(async () => { setCopied(false); setKept(await read()); setKeeper(await aboutKeeper?.()) }) }}>
      <summary>{title}</summary>
      <p className="quiet">{about} It’s only on this device, and doesn’t say which chats it was about.</p>
      {kept?.summary && <p>{kept.summary}</p>}
      {notes?.length === 0 && <p>{none}</p>}
      {!!notes?.length && <>
        <ul>{notes.map(note => <li key={note.at}>{timeOf(note)}: {outcomeOf(note)}<span className="quiet">{detailsOf(note)}</span></li>)}</ul>
        <button className="secondary" onClick={() => void attempt(async () => { await navigator.clipboard.writeText(report()); setCopied(true) })}>{copied ? 'Copied' : 'Copy'}</button>
      </>}
      {keeper && <p className="quiet">{keeper}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </details>
  )
}
