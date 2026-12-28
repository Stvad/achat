import {useEffect, useState} from 'react'
import {useChat, useChatData, useExtensions, useKept, useStill, useWholeChat} from '@/app/context'
import {messageExtrasFacet, noticesFacet, panelsFacet, roomActionsFacet, roomBannersFacet, screensFacet, settingsFacet} from '@/app/extensionPoints'
import {panelHref} from '@/app/route'
import {useSettled} from '@/app/settled'
import type {ExtensionCode, RoomExtension} from '@/chat/api'
import {beginningOf, readClaims} from '../../../shared/extension'
import {useAttempt} from '../useAttempt'
import {Changes, WhatChanged} from './Changes'
import {compare} from './compare'
import {DangerAsBefore} from './Update'
import {useAgreed} from './useCodes'
import {useIsUnverified} from './useIsUnverified'
import {useOrder} from './useOrder'
import {Answering, SentBy} from './Answering'
import {InMessage} from './InMessage'
import {fillIn, MOST_OF_NAME, Named, OwnExtensions, OwnNotice, OwnSetting, SCREEN, Untold} from './Own'
import {Claim, Code, CodeField, Danger, NO_NAME, Notes, OFF, PANEL, SafeStart, StillRuns, WORDS} from './Shown'
import './extensions.css'

const useCarried = (roomId: string) => useChatData(chat => chat.roomExtensions.list(roomId), [roomId])

/** What the person is looking at. It stays that, whatever happens to the room meanwhile, until they ask for the newer one. */
interface Shown {
  extension: RoomExtension
  code: ExtensionCode
  approved: string | null
  swapped: boolean
  /** What they had on until this version came. `isFromSame` if both are surely from the same person, as far as the messages say. */
  before: {source: string; isOwn: boolean; isFromSame: boolean} | null
}
const isSure = ({encrypted, trustIssue}: ExtensionCode) => encrypted && !trustIssue
/** How many versions somebody may have missed for the short way. */
const MOST_MISSED = 5

const Carried = ({roomId, extension, mayChange, onReplace}: {roomId: string; extension: RoomExtension; mayChange: boolean; onReplace: () => void}) => {
  const chat = useChat()
  const wholeChat = useWholeChat()
  const encrypted = useStill(useChatData(c => c.room(roomId)?.encrypted, [roomId]))
  const extensions = useExtensions()
  const [loaded, setShown] = useState<Shown | null>(null)
  const shown = useStill(loaded)
  const [failure, setProblem] = useState('')
  const problem = useStill(failure)
  const {busy, error, attempt} = useAttempt()
  const load = async () => {
    setProblem('')
    try {
      const code = await chat.roomExtensions.load(roomId, extension)
      const had = await extensions.own.ofRooms.agreedBefore(roomId, extension)
      const isByWriter = (one: ExtensionCode | null): one is ExtensionCode => !!one && isSure(one) && one.writer.id === code.writer.id
      const read = (eventId: string) => chat.roomExtensions.load(roomId, {...extension, eventId}).catch(() => null)
      /** Whether it comes after what they had, by what its writer said in each message. The server could name an older one again. */
      const comesAfter = async (eventId: string): Promise<boolean> => {
        let one: ExtensionCode | null = code
        for (let missed = 0; missed <= MOST_MISSED && isByWriter(one) && one.after !== null; missed++) {
          if (one.after === eventId) return true
          one = await read(one.after)
        }
        return false
      }
      const old = had && await read(had.eventId)
      const isFromSame = !!had && isByWriter(old) && old.source === had.source && code.addedBy === null && code.mayStillChange && await comesAfter(had.eventId)
      setShown({extension, code, before: had && {...had, isFromSame}, approved: await extensions.approved(roomId, extension), swapped: await extensions.isSwapped(roomId, extension, code.source)})
    } catch (e) {
      setProblem((e as Error).message)
    }
  }
  // Only the first time.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [])
  const hasNewer = shown !== null && shown.extension.eventId !== extension.eventId
  const {state, hasRun} = useStill({state: extensions.state(roomId, hasNewer ? shown.extension : extension), hasRun: extensions.hasRun(roomId, extension)})
  const isOn = !hasNewer && !OFF.includes(state.kind)
  /** Otherwise it's what the server has. */
  const isCopy = isOn && !!shown && shown.approved !== null
  const {isUnverified, isLooking} = useIsUnverified(shown?.code.writer)
  /** Until it's known who that is: it decides how much there is to read, and that mustn't change while somebody reads. */
  const source = !shown || (shown.before?.isFromSame && isLooking) ? null : isCopy ? shown.approved : shown.code.source
  const {name, description} = readClaims(source ?? '')
  /** It's compared only while they decide about it. */
  const before = !isOn && !hasNewer && state.kind === 'changed' ? shown?.before ?? null : null
  const isOneStep = !!before?.isFromSame && !isUnverified && encrypted === true
  const changes = before && !isOneStep && source !== null ? compare(before.source, source) : null
  const turnOn = () => attempt(async () => {
    const {writer, writtenBy} = shown!.code
    // One's own message says nothing about whose code it is: it can be pasted.
    await extensions.turnOn(roomId, extension, source!, {from: writer.mine ? null : {id: writer.id, name: beginningOf(writtenBy, MOST_OF_NAME), isChanged: false, isSure: isSure(shown!.code) && !isUnverified}})
    setShown(now => now && {...now, approved: source, swapped: false})
  })
  const turnOff = () => attempt(async () => {
    extensions.turnOff(roomId, extension)
    // The copy is gone, so this is what turning it on again would be about.
    if (shown) setShown({...shown, approved: null, swapped: await extensions.isSwapped(roomId, extension, shown.code.source)})
  })
  const makeOwn = () => {
    const {writtenBy, writer, encrypted, trustIssue} = shown!.code
    fillIn(wholeChat, extensions.own.list(), {source: source!, from: {name: writtenBy, ...writer, encrypted, trustIssue, original: source!}, here: roomId, insteadOf: {roomId, id: extension.id}})
  }
  return (
    <section>
      <h3>{name ? `“${name}”` : source === null ? 'An extension' : 'An extension without a name'}</h3>
      {description && <Claim title="What its author says">{description}</Claim>}
      {!hasNewer && <p role="status">{WORDS[state.kind]}</p>}
      <Notes state={state} />
      {!isOn && hasRun && <StillRuns />}
      {shown && <p className="quiet">
        {shown.code.addedBy ? `Written by ${shown.code.writtenBy} and, as the server says, added by ${shown.code.addedBy}.` : `Added by ${shown.code.writtenBy}.`}
        {!shown.code.mayStillChange && ' By now, not everyone named here may add extensions to this conversation.'}
        {encrypted === false && ' This conversation isn’t encrypted, so its server could have changed this, and the code.'}
      </p>}
      {shown?.code.trustIssue && <p className={shown.code.trustIssue.level === 'warning' ? 'error' : 'quiet'}>{shown.code.trustIssue.text}. Someone else could have made this, the code included.</p>}
      {shown?.swapped && <p className="error">{isCopy ? 'The server has other code for this by now. What runs is what you turned on, and that’s what is shown here.'
        : 'This isn’t the code that you turned on before, although nobody added a new version. The server may have changed it.'}</p>}
      {isOn && isCopy && name && <Answering key={source} id={extensions.own.ofRooms.idOf(roomId, extension)} name={name} only={roomId} isOfRoom />}
      {problem && <p className="error" role="alert">{problem} <button className="chip" onClick={() => void load()}>Try again</button></p>}
      {source === null ? !problem && <p className="quiet">Loading…</p> : before && isOneStep ? <WhatChanged before={before.source} now={source} /> : <>{changes && <Changes parts={changes} />}<Code source={source} /></>}
      {hasNewer ? (
        <div className="newer" role="status">
          <p>This changed while you were looking. What you see isn’t what the conversation has now.</p>
          <button className="secondary" onClick={() => { setShown(null); void load() }}>Show the new version</button>
        </div>
      ) : <>
        {source !== null && !isOn && <>{isOneStep ? <DangerAsBefore /> : <Danger />}<p>It runs only as you see it here. A new version asks again.</p></>}
        {before?.isOwn && <p>You also have the version before as your own. That one stays on here, too, until you turn it off in “Your extensions”.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="answers">
          {state.kind !== 'off' ? <button className="secondary" disabled={busy} onClick={() => void turnOff()}>{state.kind === 'stuck' ? 'Turn off on all devices' : isOn ? 'Turn off' : 'Leave off'}</button> : <span />}
          {!isOn && source !== null && <button className="primary" disabled={busy} onClick={() => void turnOn()}>{before ? 'Update' : 'Turn on'}</button>}
        </div>
      </>}
      {/* Not what the server has changed since: nobody could tell who that's from. */}
      {name && shown && !hasNewer && !shown.swapped && <div className="choices"><button className="chip" onClick={makeOwn}>Make it yours</button></div>}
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
  const extensions = useExtensions()
  const {busy, error, attempt} = useAttempt()
  const [looking, setLooking] = useState(false)
  const decided = replacing === null ? undefined : extensions.own.whole().find(({id}) => id === extensions.own.ofRooms.idOf(roomId, {id: replacing}))
  const have = useAgreed(decided?.hash && extensions.own.isOn(decided) ? decided : undefined)
  const changes = have ? compare(have, source) : null
  const staysOff = replacing !== null && extensions.own.ofRooms.isRefused(roomId, {id: replacing})
  const look = () => attempt(async () => {
    if (!readClaims(source).name) throw new Error(NO_NAME)
    setLooking(true)
  })
  const add = () => attempt(async () => {
    const added = await chat.roomExtensions.put(roomId, {name: readClaims(source).name!, source}, replacing ?? undefined)
    try {
      if (staysOff) extensions.turnOff(roomId, added) // or it would ask about what they have off
      else await extensions.turnOn(roomId, added, source)
    } catch (failure) {
      console.warn('What was decided about an extension couldn’t be kept', failure) // it's there, so it asks
    }
    onDone()
  })
  return (
    <div className="extensions" {...useSettled<HTMLDivElement>()}>
      {looking ? (
        <section key="look">
          <Named name={readClaims(source).name ?? ''} isNext />
          {changes && <Changes parts={changes} />}
          <Code source={source} />
          <Danger />
          <p>This sends the code to the conversation as a message, where everybody can look at it and turn it on for themselves. {staysOff ? 'For you it stays off.' : 'For you it’s on at once.'}</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="answers">
            <button className="secondary" disabled={busy} onClick={() => setLooking(false)}>Back</button>
            <button className="primary" disabled={busy} onClick={() => void add()}>{busy ? 'One moment…' : replacing ? 'Update' : 'Add'}</button>
          </div>
        </section>
      ) : (
        <section key="write">
          <h3>{replacing ? 'A new version' : 'Add an extension'}</h3>
          <CodeField source={source} onChange={changed => onChange({source: changed, replacing})} />
          {error && <p className="error" role="alert">{error}</p>}
          <div className="answers">
            <button className="secondary" onClick={onDone}>Cancel</button>
            <button className="primary" disabled={!source.trim()} onClick={() => void look()}>Next</button>
          </div>
        </section>
      )}
    </div>
  )
}

const RoomExtensions = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const {safe} = useExtensions()
  const carried = useStill(useCarried(roomId))
  const inOrder = useOrder(carried)
  const [may, setMayChange] = useState(false)
  const mayChange = useStill(may)
  const [unsent, setUnsent] = useKept<Unsent>('extension', roomId, isWritten)
  useEffect(() => {
    // Not knowing isn't a no. The server has the last word anyway.
    chat.roomExtensions.mayChange(roomId).then(setMayChange, () => setMayChange(true))
  }, [chat, roomId])
  if (unsent) return <Add roomId={roomId} unsent={unsent} onChange={setUnsent} onDone={() => setUnsent(null)} />
  return (
    <div className="extensions">
      <p>An extension is a small program that changes achat in one conversation, for those who turn it on. Your yes or no counts on all of your devices.{!carried.length && ' This one has none.'}</p>
      {inOrder.map(extension =>
        <Carried key={extension.id} roomId={roomId} extension={extension} mayChange={mayChange} onReplace={() => setUnsent({source: '', replacing: extension.id})} />)}
      {mayChange && <button className="secondary" onClick={() => setUnsent({source: '', replacing: null})}>Add an extension</button>}
      <p className="quiet"><SafeStart safe={safe} /></p>
      <Untold />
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
  messageExtrasFacet.of({fixed: true, id: 'sent-by-extension', place: 'bottom', Component: SentBy}),
  roomActionsFacet.of({fixed: true, id: 'active-extensions', Component: Active}),
  messageExtrasFacet.of({fixed: true, id: 'extension-in-message', place: 'bottom', Component: InMessage}),
  settingsFacet.of({fixed: true, id: 'extensions', Component: OwnSetting}, {precedence: 0.5}), // after what more people need
  screensFacet.of({fixed: true, id: SCREEN, title: 'Your extensions', wide: true, Component: OwnExtensions}),
  noticesFacet.of({fixed: true, id: 'extensions-elsewhere', Component: OwnNotice}),
  panelsFacet.of({fixed: true, id: PANEL, title: 'Extensions', fromAbout: true, beside: true, Component: RoomExtensions}),
  roomBannersFacet.of({fixed: true, id: 'undecided-extension', Component: Undecided}),
]
