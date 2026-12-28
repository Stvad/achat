import {useEffect, useMemo, useState} from 'react'
import {useChatData, useExtensions, useKept, useStill, useWholeChat} from '@/app/context'
import {RoomPicker} from '@/app/RoomPicker'
import {panelHref, screenHref} from '@/app/route'
import {SettingsSection} from '@/app/SettingsSection'
import {Sheet} from '@/app/Sheet'
import {useLasting} from '@/app/useLasting'
import type {ChatApi, Message, OwnExtension, OwnExtensionList, TrustIssue} from '@/chat/api'
import {beginningOf, besidesQuotes, extensionsIn, readClaims} from '../../../shared/extension'
import {useRoomNames} from '../roomNames'
import {useAttempt} from '../useAttempt'
import {Answering} from './Answering'
import {Claim, Code, CodeField, Danger, NO_CODE, NO_NAME, Notes, OFF, PANEL, SafeStart, StillRuns, Theirs, WORDS} from './Shown'
import {Offer} from './Offer'
import {Send} from './Send'
import {isMuchLeft} from './code'
import {useOrder} from './useOrder'

export const SCREEN = 'extensions'
const MOST_OF_NAME = 60
/** Where code waits that isn't added yet. */
const [PART, PLACE] = ['extension', 'own']

/** Again whenever the account's list changes, too. It stays what it is during a tap, because buttons stand below all of it. */
const useOwn = () => {
  const {own} = useExtensions()
  return useStill(useChatData(chat => ({
    own, readable: chat.ownExtensions.list() !== undefined, asking: own.asking(), isUntold: own.isUntold(), isPutOff: own.isPutOff(), list: own.list(), inRooms: own.ofRooms.on(),
  }), [own, own.whole()]))
}

/** Mostly it's told a moment later. Until then it may not even take room, or everything below would jump at each start. */
const UNTOLD_MS = 3000

/** Below all else, because it can come and go while somebody is about to tap something. */
export const Untold = () => {
  const {readable, isUntold} = useOwn()
  const isLate = useStill(useLasting(isUntold, UNTOLD_MS))
  return isUntold && isLate && <p className="quiet untold">{readable ? 'Your other devices don’t know yet what you changed here. achat tells them when it can.'
    : 'What you change here counts only on this device for now. Your other devices hear of it once achat is connected, and you’ve entered your recovery key on this one, in Settings under “Recovery”.'}</p>
}

const EVERYWHERE = 'In all of achat'
const Where = ({rooms}: {rooms: readonly string[] | null}) => {
  const {nameOf} = useRoomNames()
  return <p className="quiet">{rooms ? <>Only in <Theirs text={rooms.map(nameOf).join(', ')} />. achat gives it nothing of other conversations.</> : EVERYWHERE}</p>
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
          <ul className="actions"><li><button onClick={() => choose(null, close)}><b>{EVERYWHERE}</b></button></li></ul>
          <RoomPicker onPick={id => choose([id], close)} />
        </>
      )}</Sheet>}
    </div>
  )
}

const Named = ({name}: {name: string}) => <h3>{name ? <>“<Theirs text={name} />”</> : 'An extension without a name'}</h3>

/** Its id is on a line of its own, where no name can pass for it. */
const Whose = ({from, isAdded = false}: {from: OwnExtension['from'] | undefined; isAdded?: boolean}) => from && (
  <>
    <Claim title={from.isChanged ? 'You changed what was in a message of' : 'From a message of'}><Theirs text={from.name} /><small><Theirs text={from.id} /></small></Claim>
    {isAdded && !from.isSure && <p className="quiet">achat couldn’t tell whether they really sent it.</p>}
  </>
)

const One = ({extension, extension: {id, name, from, rooms, hash}, onReplace}: {extension: OwnExtension; onReplace: () => void}) => {
  const {own} = useExtensions()
  const [offering, setOffering] = useState(false)
  const [sending, setSending] = useState(false)
  const {busy, error, attempt} = useAttempt()
  const [seen, setShown] = useState<{hash: string; source: string} | null>(null)
  const shown = useStill(seen) // what's new is shown by itself
  const {state, hasRun} = useStill({state: own.state(id), hasRun: own.hasRun(id)})
  const isNew = state.kind === 'new'
  const isOn = !OFF.includes(state.kind)
  const code = shown?.hash === hash ? shown.source : null
  const show = () => attempt(async () => {
    const source = await own.code(hash)
    if (source === null) throw new Error(NO_CODE)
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
      {!isOn && hasRun && <StillRuns />}
      <Whose from={from} isAdded />
      <ChooseWhere rooms={rooms} disabled={busy} onChange={chosen => void attempt(async () => own.setRooms(id, chosen))} />
      <Answering key={hash} id={id} name={name} only={rooms?.length === 1 ? rooms[0] : null} />
      {code !== null && <Code source={code} />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="choices">
        <button className="chip" disabled={busy || (isNew && code === null)} onClick={() => void attempt(async () => (isOn ? own.turnOff(id) : own.turnOn(extension, shown?.hash)))}>{isOn ? 'Turn off' : 'Turn on'}</button>
        {state.kind === 'stuck' && <button className="chip" disabled={busy} onClick={() => void attempt(async () => own.turnOff(id))}>Turn off on all devices</button>}
        <button className="chip" disabled={busy} onClick={() => (code === null ? void show() : setShown(null))}>{code === null ? 'Show its code' : 'Hide its code'}</button>
        <button className="chip" onClick={onReplace}>New version</button>
        <button className="chip" disabled={busy} onClick={() => setOffering(true)}>Offer it to a conversation</button>
        <button className="chip" disabled={busy} onClick={() => setSending(true)}>Send it to somebody</button>
        <button className="chip" disabled={busy} onClick={() => confirm(`Remove “${name}” from all of your devices?`) && void attempt(async () => own.remove(id))}>Remove</button>
      </div>
      {sending && <Send name={name} load={() => own.code(hash)} onClose={() => setSending(false)} />}
      {offering && <Offer name={name} load={() => own.code(hash)} onClose={() => setOffering(false)} />}
    </section>
  )
}

/** What the account has, on a device where the person hasn't agreed to it. */
const Asked = ({list}: {list: OwnExtensionList}) => {
  const {own} = useExtensions()
  const {busy, error, attempt} = useAttempt()
  const [found, setCodes] = useState<ReadonlyMap<string, string> | null>(null)
  const codes = useStill(found)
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
      {list.items.map(extension => ({...extension, isOn: own.isOn(extension)})).map(({id, carried, name, from, rooms, isOn}) => (
        <section key={id}>
          {carried && !codes?.has(id) ? <h3>An extension</h3> : <Named name={carried ? readClaims(codes!.get(id)!).name ?? '' : name} />}
          {carried ? <OfRoom roomId={carried.roomId} /> : <Where rooms={rooms} />}
          <Whose from={from} isAdded />
          {!isOn && <p>{WORDS.off}</p>}
          {codes?.has(id) ? <Code source={codes.get(id)!} /> : codes && <p className="quiet">Its code hasn’t arrived on this device yet. It stays off here until you’ve seen it.</p>}
        </section>
      ))}
      <Danger />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        {own.isPutOff() ? <span /> : <button className="secondary" disabled={busy} onClick={() => void attempt(async () => own.putOff(list))}>Not on this device</button>}
        <button className="primary" disabled={busy || !codes} onClick={() => void attempt(() => own.accept(list, new Set(codes!.keys())))}>Use them here too</button>
      </div>
    </div>
  )
}

/** Opens the page with this code filled in, and who it's from. Nothing is on until the person has seen it there. */
export const fillIn = ({drafts}: Pick<ChatApi, 'drafts'>, own: readonly OwnExtension[], {source, from, insteadOf}: Pick<Unsent, 'source' | 'from' | 'insteadOf'>) => {
  const waiting = drafts.saved(PART).get(PLACE) as Partial<Unsent> | undefined
  if (waiting && isWritten(waiting) && waiting.source !== source && !confirm('There’s other code that you haven’t added yet. Put this in its place?')) return
  const sameName = own.filter(({name}) => name === readClaims(source).name)
  const [before] = sameName.length === 1 ? sameName : []
  drafts.save(PART, PLACE, {source, replacing: before?.id ?? null, rooms: before?.rooms ?? null, from, insteadOf} satisfies Unsent)
  location.hash = screenHref(SCREEN, String(Date.now())) // another address each time, for when the page is open already
}
/** In a message that has the code of an extension, such as Claude's answer to a request. With several, there's no telling which one is meant. */
export const InMessage = ({message}: {message: Message}) => {
  const chat = useWholeChat()
  const {own} = useExtensions()
  const [source, another] = useMemo(() => extensionsIn(message.body), [message.body])
  const {senderName, senderId, roomId, trustIssue, body, mine} = message
  const look = () => fillIn(chat, own.list(), {source, from: {name: senderName, id: senderId, mine, encrypted: chat.room(roomId)?.encrypted === true, trustIssue, besides: besidesQuotes(body), original: source}})
  return source !== undefined && another === undefined && <p><button className="chip" onClick={look}>Look at this extension</button></p>
}

/** Code that wasn't added yet. `replacing` is the id of the extension that it's a new version of. */
interface Unsent {
  source: string
  replacing: string | null
  rooms: readonly string[] | null
  /** Who sent the message that this code is from, and the code as it was there. */
  from?: {name: string; id: string; mine?: boolean; encrypted: boolean; trustIssue: TrustIssue | null; besides?: string | null; isEdited?: boolean; original?: string}
  /** The one of a conversation that this is made from. With both on, the person would have everything twice there. */
  insteadOf?: {roomId: string; id: string}
}
const isWritten = ({source, replacing, rooms}: Partial<Unsent>) =>
  typeof source === 'string' && source.trim() !== '' && (replacing === null || typeof replacing === 'string') && (rooms === null || Array.isArray(rooms))

/** Unlike below a message, it counts here for everybody who isn't verified, also while that isn't known: what's at stake is more
 *  than one message. */
const useIsUnverified = (from: Unsent['from']): boolean => {
  const chat = useWholeChat()
  const id = from && !from.mine ? from.id : null
  const trust = useStill(useChatData(c => (id === null ? 'verified' : c.identities.of(id)?.trust), [id]))
  useEffect(() => { if (id !== null) chat.identities.look(id).catch(error => console.warn('Who sent this extension couldn’t be checked', error)) }, [chat, id])
  return trust !== 'verified'
}

const Add = ({unsent, onChange, onDone}: {unsent: Unsent; onChange: (unsent: Unsent) => void; onDone: () => void}) => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const {source, replacing, rooms} = unsent
  /** Not once there's other code in its place. */
  const isTheirs = unsent.from?.original === undefined || isMuchLeft(unsent.from.original, source)
  const [from, insteadOf] = isTheirs ? [unsent.from, unsent.insteadOf] : []
  const {busy, error, attempt} = useAttempt()
  const [looking, setLooking] = useState(false)
  /** The same if it's tried again, or there would be two. */
  const [newId] = useState(() => crypto.randomUUID())
  const {name, description} = readClaims(source)
  const isUnverified = useIsUnverified(from)
  const whose = from ? {id: from.id, name: beginningOf(from.name, MOST_OF_NAME), isChanged: from.isEdited === true, isSure: from.encrypted && !from.trustIssue && !isUnverified} : null
  const before = own.list().find(({id}) => id === replacing)
  const isFromAnother = !!whose && !from?.mine && before?.from?.id !== whose.id
  const sameName = own.list().filter(each => each.name === name || each.id === replacing)
  const look = () => attempt(async () => {
    if (!name) throw new Error(NO_NAME)
    setLooking(true)
  })
  /** As it is by now, which can be a newer version. */
  const findTwice = () => own.ofRooms.on().find(({roomId, id}) => roomId === insteadOf?.roomId && id === insteadOf.id && (rooms === null || rooms.includes(roomId)))
  const isTwice = findTwice()
  const turnOn = () => attempt(async () => {
    await own.put({name: name!, source, rooms, from: whose}, replacing ?? newId)
    const now = findTwice() // another device can have decided about it meanwhile
    if (now) own.ofRooms.turnOff(now.roomId, {...now, addedBy: ''})
    onDone()
  })
  if (looking) return (
    <section>
      <Named name={name!} />
      {description && <Claim title="What its author says">{description}</Claim>}
      <Where rooms={rooms} />
      {isTwice && <p>The one of “<Theirs text={nameOf(isTwice.roomId)} />” is turned off for you then, or you’d have it twice there.</p>}
      {before && <p><b>This takes the place of “<Theirs text={before.name} />”, which you have now,</b> on all of your devices. To keep that one, go back and choose “Another one beside it”.</p>}
      {before && isFromAnother && <p className="error"><b>This new version is from somebody else.</b> {before.from ? <>The one you have is from <Theirs text={before.from.name} /> <small><Theirs text={before.from.id} /></small></> : 'The one you have isn’t from a message of theirs, as far as achat knows.'}</p>}
      <Whose from={whose} />
      {from?.besides && <Claim title="What else that message says"><Theirs text={from.besides} /></Claim>}
      {from?.trustIssue && <p className={from.trustIssue.level === 'warning' ? 'error' : 'quiet'}>{from.trustIssue.text}. Someone else could have made this, the code included.</p>}
      {from?.encrypted && !from.trustIssue && isUnverified && <p><b>You haven’t verified <Theirs text={whose!.name} />.</b> Someone else could have sent this in their name.</p>}
      <Code source={source} />
      {from && !from.encrypted && <p className="error"><b>achat can’t tell who wrote this.</b> The conversation it’s from isn’t encrypted, so its server could have changed the code, or sent all of it. Read it before you turn it on, also if it looks like the answer you asked for.</p>}
      <Danger />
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
      <CodeField source={source} onChange={changed => onChange({...unsent, source: changed, ...(changed.trim() ? {from: unsent.from && {...unsent.from, isEdited: true}} : {from: undefined, insteadOf: undefined})})} />
      {sameName.length > 0 && <fieldset>
        <legend>You have one with this name.</legend>
        {[...sameName.map(({id}) => ({id, label: 'A new version of the one you have'})), {id: null, label: 'Another one beside it'}].map(({id, label}) => (
          <label key={id}><input type="radio" name="replacing" checked={replacing === id} onChange={() => onChange({...unsent, replacing: id, rooms: (sameName.find(each => each.id === id) ?? unsent).rooms})} />{label}</label>
        ))}
      </fieldset>}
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
  const {own, inRooms: on} = useOwn()
  const {nameOf} = useRoomNames()
  const {error, attempt} = useAttempt()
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
  const {own, readable, asking, list} = useOwn()
  const [unsent, setUnsent] = useKept<Unsent>(PART, PLACE, isWritten)
  const inOrder = useOrder(list)
  return (
    <div className="extensions">
      <p>An extension is a small program that changes achat. These are only yours: nobody else notices, and all of your devices have them.{!list.length && !asking && readable && ' You have none.'}</p>
      {asking && <Asked key={JSON.stringify(asking)} list={asking} />}
      {unsent ? <Add unsent={unsent} onChange={setUnsent} onDone={() => setUnsent(null)} />
        : <button className="secondary" onClick={() => setUnsent({source: '', replacing: null, rooms: null})}>Add an extension</button>}
      {inOrder.map(extension => <One key={extension.id} extension={extension} onReplace={() => setUnsent({source: '', replacing: extension.id, rooms: extension.rooms})} />)}
      <OnInRooms />
      <p className="quiet"><SafeStart safe={safe} /></p>
      {safe && list.some(own.isOn) && <p className="quiet">Notifications still look as your extensions wanted.</p>}
      <Untold />
    </div>
  )
}

export const OwnSetting = () => {
  const {own, list} = useOwn()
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
