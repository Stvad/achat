// A list in Settings of what was noted on this device, such as by the service worker about notifications (public/sw/notes.js), to be copied for whoever looks into it.
import {useRef, useState} from 'react'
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

export const seconds = (ms = 0) => `${(ms / 1000).toFixed(1)}\u00A0s`

/** To the minute: in what's copied, the second would say more about which message it was. */
export const timeOf = ({at}: Pick<Note, 'at'>) => new Date(at).toLocaleString([], {dateStyle: 'short', timeStyle: 'short'})

interface Kept<N> {
  /** The newest last. */
  notes: N[]
  /** What there is to say about all of them. */
  summary?: string
}
export const NotificationNotes = <N extends Note>({title, about, none = 'None yet.', read, aboutKeeper, outcomeOf, detailsOf}: {
  title: string; about: string; none?: string; read: () => Promise<Kept<N>>;
  /** What there is to say about whoever notes these. It can take a while, so it comes below them. */
  aboutKeeper?: () => Promise<string | undefined>;
  outcomeOf: (note: N) => string; detailsOf: (note: N) => string
}) => {
  const [kept, setKept] = useState<Kept<N>>()
  /** Null while it's being asked. */
  const [keeper, setKeeper] = useState<string | null>()
  const [copied, setCopied] = useState(false)
  const {error, attempt} = useAttempt()
  const copying = useAttempt()
  /** Each time it's opened. An answer for an earlier one can come after that of a later one. */
  const opened = useRef(0)
  const look = async () => {
    const mine = ++opened.current
    /** What was copied before lacks it. */
    const tell = (set: () => void) => {
      if (mine !== opened.current) return
      set()
      setCopied(false)
    }
    setKeeper(aboutKeeper && null)
    // Each by itself: if the notes can't be read, whoever keeps them may say why.
    void aboutKeeper?.().then(text => tell(() => setKeeper(text)), error => {
      console.warn('Nobody says who keeps these notes', error)
      tell(() => setKeeper(undefined))
    })
    try {
      const found = await read()
      tell(() => setKept(found))
    } catch (failure) {
      if (mine === opened.current) throw failure
    }
  }
  const notes = kept?.notes.toReversed()
  /** For pasting somewhere. */
  const report = () => [title, kept?.summary, keeper, error || (notes?.length === 0 && none), ...(notes ?? []).map(note => `${timeOf(note)}: ${outcomeOf(note)}. ${detailsOf(note)}. ${note.agent}`)].filter(Boolean).join('\n')
  return (
    <details className="notification-notes" onToggle={({currentTarget: {open}}) => { if (open) void attempt(look) }}>
      <summary>{title}</summary>
      <p className="quiet">{about} It’s only on this device, and doesn’t say which chats it was about.</p>
      {kept?.summary && <p>{kept.summary}</p>}
      {notes?.length === 0 && <p>{none}</p>}
      {!!notes?.length && <ul>{notes.map(note => <li key={note.at}>{timeOf(note)}: {outcomeOf(note)}<span className="quiet">{detailsOf(note)}</span></li>)}</ul>}
      {(!!notes?.length || keeper) && <button className="secondary" onClick={() => void copying.attempt(async () => { await navigator.clipboard.writeText(report()); setCopied(true) })}>{copied ? 'Copied' : 'Copy'}</button>}
      {aboutKeeper && <p className="quiet" role="status">{keeper === null ? 'Asking what shows notifications here…' : keeper}</p>}
      {[error, copying.error].map((text, at) => text && <p key={at} className="error" role="alert">{text}</p>)}
    </details>
  )
}
