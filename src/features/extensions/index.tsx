import {useEffect, useState} from 'react'
import {useChat, useChatData, useExtensions} from '@/app/context'
import {panelsFacet, roomBannersFacet} from '@/app/extensionPoints'
import {panelHref} from '@/app/route'
import type {ExtensionCode, RoomExtension} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {readClaims, seen} from './code'
import './extensions.css'

const PANEL = 'extensions'
const useCarried = (roomId: string) => useChatData(chat => chat.roomExtensions.list(roomId), [roomId])

const Code = ({source}: {source: string}) => (
  <figure>
    <figcaption>All of its code, {source.split('\n').length} lines</figcaption>
    <pre>{seen(source).map((part, i) => (typeof part === 'string' ? part : <mark key={i}>{part.unseen}</mark>))}</pre>
  </figure>
)

const useStateWords = (roomId: string, extension: RoomExtension): string => {
  const state = useExtensions().state(roomId, extension)
  switch (state.kind) {
    case 'new': return 'Off, until you turn it on.'
    case 'changed': return 'This is a new version. It’s off until you turn it on.'
    case 'off': return 'Off.'
    case 'stuck': return 'Off, because achat got stuck while it was running.'
    case 'safe': return 'Off for now, because achat was started without extensions.'
    case 'slow': return 'Off until achat starts again, because it took too long over a message.'
    case 'failed': return `On, but it couldn’t be started: ${state.why}`
    case 'starting': return 'Starting…'
    case 'on': return 'On.'
  }
}

/** The code can come from anyone who may change the room, so all it says about itself is shown as a claim. */
const Carried = ({roomId, extension, mayChange, onReplace}: {roomId: string; extension: RoomExtension; mayChange: boolean; onReplace: () => void}) => {
  const chat = useChat()
  const encrypted = useChatData(c => c.room(roomId)?.encrypted, [roomId])
  const extensions = useExtensions()
  const state = useStateWords(roomId, extension)
  const {kind} = extensions.state(roomId, extension)
  const isOn = !['new', 'changed', 'off', 'stuck'].includes(kind)
  const [loaded, setLoaded] = useState<ExtensionCode | null>(null)
  const [approved, setApproved] = useState<string | null>(null)
  const [problem, setProblem] = useState('')
  const {busy, error, attempt} = useAttempt()
  useEffect(() => {
    chat.roomExtensions.load(roomId, extension).then(setLoaded, (e: Error) => setProblem(e.message))
  }, [chat, roomId, extension])
  useEffect(() => {
    extensions.approved(roomId, extension).then(setApproved, e => console.warn('The approved code couldn’t be read', e))
  }, [extensions, roomId, extension, isOn])
  const source = (isOn ? approved : null) ?? loaded?.source
  const {name, description} = readClaims(source ?? '')
  return (
    <section>
      <h3>{name ? `“${name}”` : source ? 'An extension without a name' : 'An extension'}</h3>
      {description && <p>Its author says: “{description}”</p>}
      <p role="status">{state}</p>
      {loaded && <p className="quiet">
        {loaded.addedBy ? `Written by ${loaded.writtenBy}, and, as the server says, added by ${loaded.addedBy}.` : `Added by ${loaded.writtenBy}.`}
        {!loaded.mayStillChange && ' By now, not everyone named here may add extensions to this conversation.'}
        {encrypted === false && ' This conversation isn’t encrypted, so its server could have changed this, and the code.'}
      </p>}
      {loaded?.trustIssue && <p className={loaded.trustIssue.level === 'warning' ? 'error' : 'quiet'}>{loaded.trustIssue.text}. Someone else could have made this, the code included.</p>}
      {problem && !source && <p className="error" role="alert">{problem}</p>}
      {isOn && approved && loaded && approved !== loaded.source && <p className="error">The server has other code for this by now. What runs is what you approved, and that’s what is shown here.</p>}
      {source ? <Code source={source} /> : !problem && <p className="quiet">Loading…</p>}
      {source && !isOn && <p>If you turn it on, this code runs inside achat on this device. It could read and send everything that achat can: all your conversations, and the keys to them. So turn it on only if you trust whoever wrote it. It runs only as you see it here. A new version asks again.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        {isOn || kind === 'new' || kind === 'changed'
          ? <button className="secondary" disabled={busy} onClick={() => void attempt(() => extensions.turnOff(roomId, extension))}>{isOn ? 'Turn off' : 'Leave off'}</button> : <span />}
        {!isOn && source && <button className="primary" disabled={busy} onClick={() => void attempt(() => extensions.turnOn(roomId, extension, source))}>Turn on</button>}
      </div>
      {mayChange && <div className="choices">
        <button className="chip" onClick={onReplace}>New version</button>
        <button className="chip" disabled={busy} onClick={() => confirm('Remove this extension from the conversation, for everyone?')
          && void attempt(() => chat.roomExtensions.remove(roomId, extension.id))}>Remove for everyone</button>
      </div>}
    </section>
  )
}

const Add = ({roomId, replacing, onDone}: {roomId: string; replacing: RoomExtension | null; onDone: () => void}) => {
  const chat = useChat()
  const [source, setSource] = useState('')
  const {busy, error, attempt} = useAttempt()
  const add = () => attempt(async () => {
    const {name} = readClaims(source)
    if (!name) throw new Error('This has no name. An extension begins with a comment that has its @name and @description.')
    await chat.roomExtensions.put(roomId, {name, source}, replacing?.id)
    onDone()
  })
  return (
    <form onSubmit={event => {
      event.preventDefault()
      void add()
    }}>
      <h3>{replacing ? 'A new version' : 'Add an extension'}</h3>
      <label>Its code<textarea rows={6} value={source} onChange={e => setSource(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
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
  const [mayChange, setMayChange] = useState(false)
  const [adding, setAdding] = useState<{replacing: RoomExtension | null} | null>(null)
  useEffect(() => {
    // Not knowing isn't a no. The server has the last word anyway.
    chat.roomExtensions.mayChange(roomId).then(setMayChange, () => setMayChange(true))
  }, [chat, roomId])
  if (adding) return <div className="extensions"><Add roomId={roomId} {...adding} onDone={() => setAdding(null)} /></div>
  return (
    <div className="extensions">
      <p>An extension is a small program that changes achat in one conversation, for those who turn it on.{!carried.length && ' This one has none.'}</p>
      {carried.map(extension => <Carried key={`${extension.id} ${extension.eventId}`} roomId={roomId} extension={extension} mayChange={mayChange} onReplace={() => setAdding({replacing: extension})} />)}
      {mayChange && <button className="secondary" onClick={() => setAdding({replacing: null})}>Add an extension</button>}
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

export const extensionsFeature = [
  panelsFacet.of({id: PANEL, title: 'Extensions', fromAbout: true, Component: RoomExtensions}),
  roomBannersFacet.of({id: 'undecided-extension', Component: Undecided}),
]
