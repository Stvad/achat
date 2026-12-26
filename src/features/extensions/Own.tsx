import {useEffect, useState} from 'react'
import {useChatData, useExtensions, useKept} from '@/app/context'
import {screenHref} from '@/app/route'
import {SettingsSection} from '@/app/SettingsSection'
import type {OwnExtension} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {readClaims} from './code'
import {Code, Notes, OFF, SafeStart, WORDS} from './Shown'

export const SCREEN = 'extensions'

/** Again whenever the account's list changes, too. */
const useOwn = () => {
  const {own} = useExtensions()
  return useChatData(chat => ({own, readable: chat.ownExtensions.list() !== null, list: own.list(), asking: own.asking(), isBehind: own.isBehind()}), [own, own.list()])
}

const Where = ({rooms}: {rooms: readonly string[] | null}) => {
  const names = useChatData(chat => rooms?.map(id => chat.room(id)?.name ?? 'a conversation you’re not in any more').join(', '), [rooms])
  return <p className="quiet">{names === undefined ? 'In all of achat.' : `Only in ${names}.`}</p>
}

const Named = ({name}: {name: string}) => <h3>{name ? `“${name}”` : 'An extension without a name'}</h3>

const REACH = 'This code runs inside achat on all of your devices. It could read and send everything that achat can: all your conversations, and the keys to them. So turn it on only if you trust whoever wrote it.'

const One = ({extension: {id, name, rooms}, onReplace}: {extension: OwnExtension; onReplace: () => void}) => {
  const {own} = useExtensions()
  const {busy, error, attempt} = useAttempt()
  const [code, setCode] = useState<string | null>(null)
  const state = own.state(id)
  const isOn = !OFF.includes(state.kind)
  return (
    <section>
      <Named name={name} />
      <Where rooms={rooms} />
      <p role="status">{WORDS[state.kind]}</p>
      <Notes state={state} />
      {!isOn && own.hasRun(id) && <p>What it started can go on until achat is opened again. <button className="chip" onClick={() => location.reload()}>Open again now</button></p>}
      {code !== null && <Code source={code} />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="choices">
        <button className="chip" disabled={busy} onClick={() => void attempt(() => (isOn ? own.turnOff(id) : own.turnOn(id)))}>{isOn ? 'Turn off' : 'Turn on'}</button>
        {code === null && <button className="chip" disabled={busy} onClick={() => void attempt(async () => setCode(await own.code(id) ?? ''))}>Show its code</button>}
        <button className="chip" onClick={onReplace}>New version</button>
        <button className="chip" disabled={busy} onClick={() => confirm('Remove this extension from all of your devices?') && void attempt(() => own.remove(id))}>Remove</button>
      </div>
    </section>
  )
}

/** On a device that has none yet, for what the others have. */
const Asked = ({extensions}: {extensions: readonly OwnExtension[]}) => {
  const {own} = useExtensions()
  const {busy, error, attempt} = useAttempt()
  const [codes, setCodes] = useState<ReadonlyMap<string, string> | null>(null)
  const look = () => attempt(async () => setCodes(new Map(await Promise.all(extensions.map(async extension => [extension.id, await own.codeAsked(extension)] as const)))))
  // Only the first time. Another list gets a component of its own.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void look(), [])
  return (
    <>
      <p>You have these extensions on another device. This one hasn’t run them yet, and can’t tell whether the server shows it your newest list. If one is missing here or shouldn’t be on, change that on the other device first.</p>
      {extensions.map(({id, name, rooms, on}) => (
        <section key={id}>
          <Named name={name} />
          <Where rooms={rooms} />
          {!on && <p>{WORDS.off}</p>}
          {codes?.has(id) && <Code source={codes.get(id)!} />}
        </section>
      ))}
      <p>{REACH}</p>
      {error && <p className="error" role="alert">{error} <button className="chip" onClick={() => void look()}>Try again</button></p>}
      <button className="primary" disabled={busy || !codes} onClick={() => void attempt(() => own.accept(extensions))}>Use them here too</button>
    </>
  )
}

/** Code that wasn't added yet. `replacing` is the id of the extension that it's a new version of. */
interface Unsent {
  source: string
  replacing: string | null
  rooms: readonly string[] | null
}
const isWritten = ({source, replacing, rooms}: Partial<Unsent>) =>
  typeof source === 'string' && source.trim() !== '' && (replacing === null || typeof replacing === 'string') && (rooms === null || Array.isArray(rooms))

const Add = ({unsent, onChange, onDone}: {unsent: Unsent; onChange: (unsent: Unsent) => void; onDone: () => void}) => {
  const {own} = useExtensions()
  const {source, replacing, rooms} = unsent
  const {busy, error, attempt} = useAttempt()
  const [looking, setLooking] = useState(false)
  const all = useChatData(chat => chat.rooms().filter(({invited}) => !invited).toSorted((a, b) => a.name.localeCompare(b.name)), [])
  const {name, description} = readClaims(source)
  const look = () => attempt(async () => {
    if (!name) throw new Error('This has no name. An extension begins with a comment that has its @name and @description.')
    setLooking(true)
  })
  const turnOn = () => attempt(async () => {
    await own.put({name: name!, source, rooms}, replacing ?? undefined)
    onDone()
  })
  if (looking) return (
    <section>
      <Named name={name!} />
      {description && <figure className="claim"><figcaption>What its author says</figcaption><blockquote>{description}</blockquote></figure>}
      <Where rooms={rooms} />
      <Code source={source} />
      <p>{REACH}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={() => setLooking(false)}>Back</button>
        <button className="primary" disabled={busy} onClick={() => void turnOn()}>{busy ? 'Saving…' : 'Turn on'}</button>
      </div>
    </section>
  )
  return (
    <form onSubmit={event => {
      event.preventDefault()
      void look()
    }}>
      <h3>{replacing ? 'A new version' : 'Add an extension'}</h3>
      <label>Its code<textarea rows={6} value={source} onChange={e => onChange({...unsent, source: e.target.value})} autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
      <label>Where
        <select value={rooms?.[0] ?? ''} onChange={e => onChange({...unsent, rooms: e.target.value ? [e.target.value] : null})}>
          <option value="">In all of achat</option>
          {all.map(room => <option key={room.id} value={room.id}>Only in {room.name}</option>)}
        </select>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button type="button" className="secondary" onClick={onDone}>Cancel</button>
        <button className="primary" disabled={!source.trim()}>Next</button>
      </div>
    </form>
  )
}

export const OwnExtensions = () => {
  const {safe} = useExtensions()
  const {own, readable, list, asking, isBehind} = useOwn()
  const [unsent, setUnsent] = useKept<Unsent>('extension', 'own', isWritten)
  const {busy, error, attempt} = useAttempt()
  if (asking) return <div className="extensions"><Asked key={JSON.stringify(asking)} extensions={asking} /></div>
  if (unsent) return <div className="extensions"><Add unsent={unsent} onChange={setUnsent} onDone={() => setUnsent(null)} /></div>
  return (
    <div className="extensions">
      <p>An extension is a small program that changes achat. These are only yours: nobody else notices, and all of your devices have them.{!list.length && readable && ' You have none.'}</p>
      {!readable && <p className="quiet">Your extensions can’t be read from your account right now. That needs a connection, and your recovery key once on this device, in Settings under “Recovery”.</p>}
      {isBehind && <div className="newer" role="status">
        <p>Your account doesn’t have these any more, or not as you left them. This device still does.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="secondary" disabled={busy} onClick={() => void attempt(own.saveAgain)}>Save them to your account again</button>
      </div>}
      {list.map(extension => <One key={extension.id} extension={extension} onReplace={() => setUnsent({source: '', replacing: extension.id, rooms: extension.rooms})} />)}
      {readable && <button className="secondary" onClick={() => setUnsent({source: '', replacing: null, rooms: null})}>Add an extension</button>}
      <p className="quiet"><SafeStart safe={safe} /></p>
    </div>
  )
}

export const OwnSetting = () => {
  const {own, list} = useOwn()
  const on = list.filter(({id}) => !OFF.includes(own.state(id).kind)).length
  return (
    <SettingsSection title="Extensions">
      <p>Small programs that change achat for you, on all of your devices.{on > 0 && ` ${on} ${on === 1 ? 'is' : 'are'} on.`}</p>
      <a className="chip" href={screenHref(SCREEN)}>{list.length ? 'Show' : 'Add one'}</a>
    </SettingsSection>
  )
}

export const OwnNotice = () => {
  const {asking} = useOwn()
  return asking && <a className="undecided-extension" href={screenHref(SCREEN)}>You have extensions on another device<b>Look at them</b></a>
}
