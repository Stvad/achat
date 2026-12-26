import {useEffect, useState} from 'react'
import {useChat, useChatData, useExtensions, useKept} from '@/app/context'
import {panelsFacet, roomActionsFacet, roomBannersFacet} from '@/app/extensionPoints'
import {panelHref} from '@/app/route'
import type {ExtensionCode, RoomExtension} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {countLines, readClaims, seen} from './code'
import './extensions.css'

const PANEL = 'extensions'
const useCarried = (roomId: string) => useChatData(chat => chat.roomExtensions.list(roomId), [roomId])

/** Something written by whoever wrote the extension. Never in achat's own words, which it could imitate. */
const Theirs = ({text}: {text: string}) => seen(text).map((part, i) => (typeof part === 'string' ? part : <mark key={i}>{part.unseen}</mark>))
const MOST_OF_ERROR = 300

const Code = ({source}: {source: string}) => (
  <figure>
    <figcaption>All of its code, {countLines(source)} lines</figcaption>
    <pre><Theirs text={source} /></pre>
  </figure>
)

const WORDS = {
  new: 'Off, until you turn it on.',
  changed: 'This is a new version. It’s off until you turn it on.',
  off: 'Off.',
  stuck: 'Off, because achat got stuck while it was running.',
  safe: 'Off for now, because achat was started without extensions.',
  slow: 'Off until achat starts again, because it took too long.',
  broken: 'Off until achat starts again, because something it shows couldn’t be drawn.',
  failed: 'On, but it couldn’t be started.',
  starting: 'Starting…',
  on: 'On.',
}
const OFF = ['new', 'changed', 'off', 'stuck']

/** What the person is looking at. It stays that, whatever happens to the room meanwhile, until they ask for the newer one. */
interface Shown {
  extension: RoomExtension
  code: ExtensionCode
  approved: string | null
  swapped: boolean
}

const Carried = ({roomId, extension, mayChange, onReplace}: {roomId: string; extension: RoomExtension; mayChange: boolean; onReplace: () => void}) => {
  const chat = useChat()
  const encrypted = useChatData(c => c.room(roomId)?.encrypted, [roomId])
  const extensions = useExtensions()
  const [shown, setShown] = useState<Shown | null>(null)
  const [problem, setProblem] = useState('')
  const {busy, error, attempt} = useAttempt()
  const load = async () => {
    setProblem('')
    try {
      const code = await chat.roomExtensions.load(roomId, extension)
      setShown({extension, code, approved: await extensions.approved(roomId, extension), swapped: await extensions.isSwapped(roomId, extension, code.source)})
    } catch (e) {
      setProblem((e as Error).message)
    }
  }
  // Only the first time.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [])
  const hasNewer = shown !== null && shown.extension.eventId !== extension.eventId
  const state = extensions.state(roomId, hasNewer ? shown.extension : extension)
  const isOn = !hasNewer && !OFF.includes(state.kind)
  const source = shown && (isOn && shown.approved !== null ? shown.approved : shown.code.source)
  const {name, description} = readClaims(source ?? '')
  const turnOn = () => attempt(async () => {
    await extensions.turnOn(roomId, extension, source!)
    setShown(now => now && {...now, approved: source, swapped: false})
  })
  const turnOff = () => attempt(async () => {
    extensions.turnOff(roomId, extension)
    // The copy is gone, so this is what turning it on again would be about.
    if (shown) setShown({...shown, approved: null, swapped: await extensions.isSwapped(roomId, extension, shown.code.source)})
  })
  return (
    <section>
      <h3>{name ? `“${name}”` : source === null ? 'An extension' : 'An extension without a name'}</h3>
      {description && <figure className="claim"><figcaption>What its author says</figcaption><blockquote>{description}</blockquote></figure>}
      {!hasNewer && <p role="status">{WORDS[state.kind]}</p>}
      {(state.kind === 'failed' || state.kind === 'broken') && <figure className="claim"><figcaption>What went wrong</figcaption><blockquote><Theirs text={state.why.slice(0, MOST_OF_ERROR)} /></blockquote></figure>}
      {state.kind === 'on' && state.problems.length > 0 && <figure className="claim"><figcaption>What has no effect</figcaption><blockquote>{state.problems.map(problem => <p key={problem}><Theirs text={problem} /></p>)}</blockquote></figure>}
      {!isOn && extensions.hasRun(roomId, extension) && <p>What it started can go on until achat is opened again. <button className="chip" onClick={() => location.reload()}>Open again now</button></p>}
      {shown && <p className="quiet">
        {shown.code.addedBy ? `Written by ${shown.code.writtenBy} and, as the server says, added by ${shown.code.addedBy}.` : `Added by ${shown.code.writtenBy}.`}
        {!shown.code.mayStillChange && ' By now, not everyone named here may add extensions to this conversation.'}
        {encrypted === false && ' This conversation isn’t encrypted, so its server could have changed this, and the code.'}
      </p>}
      {shown?.code.trustIssue && <p className={shown.code.trustIssue.level === 'warning' ? 'error' : 'quiet'}>{shown.code.trustIssue.text}. Someone else could have made this, the code included.</p>}
      {shown?.swapped && <p className="error">{isOn ? 'The server has other code for this by now. What runs is what you turned on, and that’s what is shown here.'
        : 'This isn’t the code that you turned on before, although nobody added a new version. The server may have changed it.'}</p>}
      {problem && <p className="error" role="alert">{problem} <button className="chip" onClick={() => void load()}>Try again</button></p>}
      {source === null ? !problem && <p className="quiet">Loading…</p> : <Code source={source} />}
      {hasNewer ? (
        <div className="newer" role="status">
          <p>This changed while you were looking. What you see isn’t what the conversation has now.</p>
          <button className="secondary" onClick={() => { setShown(null); void load() }}>Show the new version</button>
        </div>
      ) : <>
        {source !== null && !isOn && <p>If you turn it on, this code runs inside achat on this device. It could read and send everything that achat can: all your conversations, and the keys to them. So turn it on only if you trust whoever wrote it. It runs only as you see it here. A new version asks again.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="answers">
          {isOn || state.kind === 'new' || state.kind === 'changed' ? <button className="secondary" disabled={busy} onClick={() => void turnOff()}>{isOn ? 'Turn off' : 'Leave off'}</button> : <span />}
          {!isOn && source !== null && <button className="primary" disabled={busy} onClick={() => void turnOn()}>Turn on</button>}
        </div>
      </>}
      {mayChange && <div className="choices">
        <button className="chip" onClick={onReplace}>New version</button>
        <button className="chip" disabled={busy} onClick={() => confirm('Remove this extension from the conversation, for everyone?')
          && void attempt(() => chat.roomExtensions.remove(roomId, extension.id))}>Remove for everyone</button>
      </div>}
    </section>
  )
}

/** Code that wasn't added yet. `replacing` is the id of the extension that it's a new version of. */
interface Unsent {
  source: string
  replacing: string | null
}
const isWritten = ({source, replacing}: Partial<Unsent>) => typeof source === 'string' && source.trim() !== '' && (replacing === null || typeof replacing === 'string')

const Add = ({roomId, unsent: {source, replacing}, onChange, onDone}: {roomId: string; unsent: Unsent; onChange: (unsent: Unsent) => void; onDone: () => void}) => {
  const chat = useChat()
  const {busy, error, attempt} = useAttempt()
  const add = () => attempt(async () => {
    const {name} = readClaims(source)
    if (!name) throw new Error('This has no name. An extension begins with a comment that has its @name and @description.')
    await chat.roomExtensions.put(roomId, {name, source}, replacing ?? undefined)
    onDone()
  })
  return (
    <form onSubmit={event => {
      event.preventDefault()
      void add()
    }}>
      <h3>{replacing ? 'A new version' : 'Add an extension'}</h3>
      <label>Its code<textarea rows={6} value={source} onChange={e => onChange({source: e.target.value, replacing})} autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
      <p className="quiet">This sends the code to the conversation as a message. It runs for nobody until they turn it on themselves, you included.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button type="button" className="secondary" onClick={onDone}>Cancel</button>
        <button className="primary" disabled={busy || !source.trim()}>{busy ? 'Adding…' : 'Add'}</button>
      </div>
    </form>
  )
}

const RoomExtensions = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const {safe} = useExtensions()
  const carried = useCarried(roomId)
  /** In the order they came here, so that a new one doesn't push another's buttons under a finger. */
  const [order] = useState(() => new Set<string>())
  carried.forEach(({id}) => order.add(id))
  const [mayChange, setMayChange] = useState(false)
  const [unsent, setUnsent] = useKept<Unsent>('extension', roomId, isWritten)
  useEffect(() => {
    // Not knowing isn't a no. The server has the last word anyway.
    chat.roomSettings.allowed(roomId).then(({change}) => setMayChange(change), () => setMayChange(true))
  }, [chat, roomId])
  if (unsent) return <div className="extensions"><Add roomId={roomId} unsent={unsent} onChange={setUnsent} onDone={() => setUnsent(null)} /></div>
  return (
    <div className="extensions">
      <p>An extension is a small program that changes achat in one conversation, for those who turn it on.{!carried.length && ' This one has none.'}</p>
      {[...order].flatMap(id => carried.find(extension => extension.id === id) ?? []).map(extension =>
        <Carried key={extension.id} roomId={roomId} extension={extension} mayChange={mayChange} onReplace={() => setUnsent({source: '', replacing: extension.id})} />)}
      {mayChange && <button className="secondary" onClick={() => setUnsent({source: '', replacing: null})}>Add an extension</button>}
      <p className="quiet">{safe ? <>achat was started without extensions. <a href="/">Start it with them</a></>
        : <>If achat doesn’t work any more: <a href="/?safe">start it without any extensions</a></>}</p>
    </div>
  )
}

/** Says nothing that comes from the extension, which could pretend to be a word from achat. */
const Undecided = ({roomId}: {roomId: string}) => {
  const extensions = useExtensions()
  const kinds = useCarried(roomId).map(extension => extensions.state(roomId, extension).kind)
  if (extensions.safe || !kinds.some(kind => kind === 'new' || kind === 'changed')) return null
  return (
    <a className="undecided-extension" href={panelHref(roomId, PANEL)}>
      {kinds.includes('changed') ? 'An extension of this conversation has changed' : 'This conversation has an extension'}<b>Look at it</b>
    </a>
  )
}

/** The way to where they're switched off. An extension can change every other one, such as the page about the room. */
const Active = ({roomId}: {roomId: string}) => {
  const extensions = useExtensions()
  if (!useCarried(roomId).some(extension => !OFF.includes(extensions.state(roomId, extension).kind))) return null
  return (
    <a className="icon-button active-extensions" href={panelHref(roomId, PANEL)} aria-label="Extensions that are on" title="Extensions that are on">
      <svg viewBox="0 0 24 24" aria-hidden><path d="M9.500 6.500V6a2.500 2.500 0 0 1 5 0v.5H18v4h.5a2.500 2.500 0 0 1 0 5H18V20h-4.500v-.5a2 2 0 0 0-4 0v.5H5v-4.500h.5a2.500 2.500 0 0 0 0-5H5v-4z" /></svg>
    </a>
  )
}

export const extensionsFeature = [
  roomActionsFacet.of({fixed: true, id: 'active-extensions', Component: Active}),
  panelsFacet.of({fixed: true, id: PANEL, title: 'Extensions', fromAbout: true, Component: RoomExtensions}),
  roomBannersFacet.of({fixed: true, id: 'undecided-extension', Component: Undecided}),
]
