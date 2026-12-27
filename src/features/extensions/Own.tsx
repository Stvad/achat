import {useEffect, useState} from 'react'
import {useChatData, useExtensions, useKept} from '@/app/context'
import {RoomPicker} from '@/app/RoomPicker'
import {panelHref, screenHref} from '@/app/route'
import {SettingsSection} from '@/app/SettingsSection'
import {Sheet} from '@/app/Sheet'
import type {OwnExtension, OwnExtensionList} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {Answering} from './Answering'
import {readClaims} from './code'
import {Claim, Code, CodeField, DANGER, NO_NAME, Notes, OFF, SafeStart, StillRuns, Theirs, WORDS} from './Shown'

export const SCREEN = 'extensions'
/** Of a room, for those that it carries. */
export const PANEL = 'extensions'

/** Again whenever the account's list changes, too. */
const useOwn = () => {
  const {own} = useExtensions()
  return useChatData(chat => ({own, readable: chat.ownExtensions.list() !== undefined, asking: own.asking(), isUntold: own.isUntold(), isPutOff: own.isPutOff()}), [own, own.whole()])
}

export const Untold = () => {
  const {readable, isUntold} = useOwn()
  return isUntold && <p className="quiet untold">{readable ? 'Your other devices don’t know yet what you changed here. achat tells them when it can.'
    : 'What you change here counts only on this device for now. Your other devices hear of it once achat is connected, and you’ve entered your recovery key on this one, in Settings under “Recovery”.'}</p>
}

const EVERYWHERE = 'In all of achat'
const useRoomNames = () => {
  const rooms = useChatData(chat => chat.rooms().filter(({invited}) => !invited).map(({id, name}) => ({id, name})).sort((a, b) => a.name.localeCompare(b.name)), [])
  const isAmbiguous = (name: string) => rooms.filter(room => room.name === name).length > 1
  return {
    rooms,
    /** With the id, where the name could be another room's. */
    nameOf: (id: string) => {
      const room = rooms.find(each => each.id === id)
      return room ? isAmbiguous(room.name) ? `${room.name} (${id})` : room.name : 'a conversation you’re not in any more'
    },
  }
}

const Where = ({rooms}: {rooms: readonly string[] | null}) => {
  const {nameOf} = useRoomNames()
  return <p className="quiet">{rooms ? <>Only in <Theirs text={rooms.map(nameOf).join(', ')} /></> : EVERYWHERE}</p>
}

const OfRoom = ({roomId}: {roomId: string}) => {
  const {nameOf} = useRoomNames()
  return <p className="quiet">Only in <Theirs text={nameOf(roomId)} />, where everyone can choose to turn it on</p>
}

/** Not inside a form, which would take a choice for sending it off. */
const ChooseWhere = ({rooms, onChange, disabled}: {rooms: readonly string[] | null; onChange: (rooms: readonly string[] | null) => void; disabled?: boolean}) => {
  const [open, setOpen] = useState(false)
  const choose = (chosen: readonly string[] | null, close: () => void) => {
    close()
    onChange(chosen)
  }
  return (
    <div className="where">
      <Where rooms={rooms} />
      <button className="chip" disabled={disabled} onClick={() => setOpen(true)}>Change where</button>
      {open && <Sheet label="Where should it count?" wide onClose={() => setOpen(false)}>{close => (
        <>
          <button onClick={() => choose(null, close)}><b>{EVERYWHERE}</b></button>
          <RoomPicker onPick={id => choose([id], close)} />
        </>
      )}</Sheet>}
    </div>
  )
}

const Named = ({name}: {name: string}) => <h3>{name ? <>“<Theirs text={name} />”</> : 'An extension without a name'}</h3>

const REACH = `This code runs inside achat on all of your devices. ${DANGER}`

const One = ({extension: {id, name, rooms, hash}, onReplace}: {extension: OwnExtension; onReplace: () => void}) => {
  const {own} = useExtensions()
  const {busy, error, attempt} = useAttempt()
  const [shown, setShown] = useState<{hash: string; source: string} | null>(null)
  const state = own.state(id)
  const isNew = state.kind === 'new'
  const isOn = !OFF.includes(state.kind)
  const code = shown?.hash === hash ? shown.source : null
  const show = () => attempt(async () => {
    const source = await own.code(hash)
    if (source === null) throw new Error('Its code hasn’t arrived on this device yet.')
    setShown({hash, source})
  })
  // It can only be turned on once it's been seen.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (isNew) void show() }, [isNew, hash])
  return (
    <section>
      <Named name={name} />
      <p role="status">{WORDS[state.kind]}</p>
      <Notes state={state} />
      {!isOn && own.hasRun(id) && <StillRuns />}
      <ChooseWhere rooms={rooms} disabled={busy} onChange={chosen => void attempt(async () => own.setRooms(id, chosen))} />
      <Answering key={hash} id={id} name={name} />
      {code !== null && <Code source={code} />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="choices">
        <button className="chip" disabled={busy || (isNew && code === null)} onClick={() => void attempt(async () => (isOn ? own.turnOff(id) : own.turnOn(id, shown?.hash)))}>{isOn ? 'Turn off' : 'Turn on'}</button>
        {state.kind === 'stuck' && <button className="chip" disabled={busy} onClick={() => void attempt(async () => own.turnOff(id))}>Turn off on all devices</button>}
        <button className="chip" disabled={busy} onClick={() => (code === null ? void show() : setShown(null))}>{code === null ? 'Show its code' : 'Hide its code'}</button>
        <button className="chip" onClick={onReplace}>New version</button>
        <button className="chip" disabled={busy} onClick={() => confirm(`Remove “${name}” from all of your devices?`) && void attempt(async () => own.remove(id))}>Remove</button>
      </div>
    </section>
  )
}

/** What the account has, on a device where the person hasn't agreed to it. */
const Asked = ({list}: {list: OwnExtensionList}) => {
  const {own} = useExtensions()
  const {busy, error, attempt} = useAttempt()
  const [codes, setCodes] = useState<ReadonlyMap<string, string> | null>(null)
  const look = () => attempt(async () => {
    const found = await Promise.all(list.items.map(extension => own.codeAsked(extension).then(source => [[extension.id, source] as const], () => [])))
    setCodes(new Map(found.flat()))
  })
  // Only the first time. Another list gets a component of its own.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void look(), [])
  return (
    <div className="asked">
      <p>You have these extensions on another device. This one hasn’t run them yet, and can’t tell whether the server shows it your newest list. If one is missing here or shouldn’t be on, look at the other device first.</p>
      {list.items.map(extension => ({...extension, isOn: own.isOn(extension)})).map(({id, carried, name, rooms, isOn}) => (
        <section key={id}>
          {carried && !codes?.has(id) ? <h3>An extension</h3> : <Named name={carried ? readClaims(codes!.get(id)!).name ?? '' : name} />}
          {carried ? <OfRoom roomId={carried.roomId} /> : <Where rooms={rooms} />}
          {!isOn && <p>{WORDS.off}</p>}
          {codes?.has(id) ? <Code source={codes.get(id)!} /> : codes && <p className="quiet">Its code hasn’t arrived on this device yet. It stays off here until you’ve seen it.</p>}
        </section>
      ))}
      <p>{REACH}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        {own.isPutOff() ? <span /> : <button className="secondary" disabled={busy} onClick={() => void attempt(async () => own.putOff())}>Not on this device</button>}
        <button className="primary" disabled={busy || !codes} onClick={() => void attempt(() => own.accept(list, new Set(codes!.keys())))}>Use them here too</button>
      </div>
    </div>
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
  /** The same if it's tried again, or there would be two. */
  const [newId] = useState(() => crypto.randomUUID())
  const {name, description} = readClaims(source)
  const look = () => attempt(async () => {
    if (!name) throw new Error(NO_NAME)
    setLooking(true)
  })
  const turnOn = () => attempt(async () => {
    await own.put({name: name!, source, rooms}, replacing ?? newId)
    onDone()
  })
  if (looking) return (
    <section>
      <Named name={name!} />
      {description && <Claim title="What its author says">{description}</Claim>}
      <Where rooms={rooms} />
      <Code source={source} />
      <p>{REACH}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={() => setLooking(false)}>Back</button>
        <button className="primary" disabled={busy} onClick={() => void turnOn()}>Turn on</button>
      </div>
    </section>
  )
  return (
    <section>
      <h3>{replacing ? 'A new version' : 'Add an extension'}</h3>
      <CodeField source={source} onChange={changed => onChange({...unsent, source: changed})} />
      <ChooseWhere rooms={rooms} onChange={chosen => onChange({...unsent, rooms: chosen})} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={onDone}>Cancel</button>
        <button className="primary" disabled={!source.trim()} onClick={() => void look()}>Next</button>
      </div>
    </section>
  )
}

/** Those of conversations that are on. The conversation may not have one any more, or the person may have left it, so they can be
 *  turned off here too. */
const OnInRooms = () => {
  const {own} = useOwn()
  const {nameOf} = useRoomNames()
  const {error, attempt} = useAttempt()
  const on = own.ofRooms.on()
  return on.length > 0 && (
    <section>
      <h3>From conversations</h3>
      <p>You’ve turned these on. Each works only in its conversation, for as long as that has it.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="in-rooms">{on.map(one => (
        <li key={`${one.roomId} ${one.id}`} className="where">
          <span><a href={panelHref(one.roomId, PANEL)}><Theirs text={nameOf(one.roomId)} /></a>{own.answers.rooms(own.ofRooms.idOf(one.roomId, one)).length > 0 && <small className="quiet"> Answers by itself</small>}</span>
          <button className="chip" aria-label={`Turn off the extension of ${nameOf(one.roomId)}`} onClick={() => void attempt(async () => own.ofRooms.turnOff(one.roomId, {...one, addedBy: ''}))}>Turn off</button>
        </li>
      ))}</ul>
    </section>
  )
}

export const OwnExtensions = () => {
  const {safe} = useExtensions()
  const {own, readable, asking} = useOwn()
  const [unsent, setUnsent] = useKept<Unsent>('extension', 'own', isWritten)
  const list = own.list()
  return (
    <div className="extensions">
      <p>An extension is a small program that changes achat. These are only yours: nobody else notices, and all of your devices have them.{!list.length && !asking && readable && ' You have none.'}</p>
      <Untold />
      {asking && <Asked key={JSON.stringify(asking)} list={asking} />}
      {unsent ? <Add unsent={unsent} onChange={setUnsent} onDone={() => setUnsent(null)} />
        : <button className="secondary" onClick={() => setUnsent({source: '', replacing: null, rooms: null})}>Add an extension</button>}
      {list.map(extension => <One key={extension.id} extension={extension} onReplace={() => setUnsent({source: '', replacing: extension.id, rooms: extension.rooms})} />)}
      <OnInRooms />
      <p className="quiet"><SafeStart safe={safe} /></p>
    </div>
  )
}

export const OwnSetting = () => {
  const {own} = useOwn()
  const list = own.list()
  const on = list.filter(({id}) => own.state(id).kind === 'on').length
  return (
    <SettingsSection title="Extensions">
      <p>Small programs that change achat for you, on all of your devices.{on > 0 && ` ${on} ${on === 1 ? 'is' : 'are'} on.`}</p>
      <a className="chip" href={screenHref(SCREEN)}>{list.length ? 'Show' : 'Add one'}</a>
    </SettingsSection>
  )
}

export const OwnNotice = () => {
  const {asking, isPutOff} = useOwn()
  return asking && !isPutOff && <a className="undecided-extension" href={screenHref(SCREEN)}>You have extensions on another device<b>Look at them</b></a>
}
