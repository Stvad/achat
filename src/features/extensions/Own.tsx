import {useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode} from 'react'
import {useChatData, useExtensions, useKept, useStill, useWholeChat} from '@/app/context'
import {leaveScreen} from '@/app/leave'
import {panelHref, routeBefore, screenHref} from '@/app/route'
import {SettingsSection} from '@/app/SettingsSection'
import {dropSecondTap, Settled, useSettled} from '@/app/settled'
import {useLasting} from '@/app/useLasting'
import type {ChatApi, Message, OwnExtension, OwnExtensionList, TrustIssue} from '@/chat/api'
import {beginningOf, besidesQuotes, extensionsIn, readClaims} from '../../../shared/extension'
import {useRoomNames} from '../roomNames'
import {useAttempt} from '../useAttempt'
import {Answering} from './Answering'
import {AskForWhom, ChangeForWhom, Where, type ForWhom} from './ForWhom'
import {Claim, Code, CodeField, Danger, NO_CODE, NO_NAME, Notes, OFF, PANEL, SafeStart, StillRuns, Theirs, WORDS} from './Shown'
import {Offer, OfferButton, useOffer, WhatHappens} from './Offer'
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
  const {readable, isUntold, asking} = useOwn()
  const isLate = useStill(useLasting(isUntold, UNTOLD_MS))
  return isUntold && isLate && <p className="quiet untold">{asking ? 'This device doesn’t follow your extensions yet, so what you change here counts only here.' : readable ? 'Your other devices don’t know yet what you changed here. achat tells them when it can.'
    : 'What you change here counts only on this device for now. Your other devices hear of it once achat is connected, and you’ve entered your recovery key on this one, in Settings under “Recovery”.'}</p>
}

const OfRoom = ({roomId}: {roomId: string}) => {
  const {nameOf} = useRoomNames()
  return <p className="quiet">Only in <Theirs text={nameOf(roomId)} />, where everyone can choose to turn it on</p>
}

/** With `isNext` it takes the focus: what had it is gone, and keys and screen readers go on from here. */
const Heading = ({isNext = false, children}: {isNext?: boolean; children: ReactNode}) => {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (isNext) heading.current!.focus() }, [isNext])
  return <h3 ref={heading} tabIndex={isNext ? -1 : undefined}>{children}</h3>
}
const Named = ({name, isNext}: {name: string; isNext?: boolean}) => <Heading isNext={isNext}>{name ? <>“<Theirs text={name} />”</> : 'An extension without a name'}</Heading>

/** Its id is on a line of its own, where no name can pass for it. */
const Whose = ({from, isAdded = false}: {from: OwnExtension['from'] | undefined; isAdded?: boolean}) => from && (
  <>
    <Claim title={from.isChanged ? 'You changed what was in a message of' : 'From a message of'}><Theirs text={from.name} /><small><Theirs text={from.id} /></small></Claim>
    {isAdded && !from.isSure && <p className="quiet">achat couldn’t tell whether they really sent it.</p>}
  </>
)

const One = ({extension, extension: {id, name, from, rooms, hash}, isNext, onReplace}: {extension: OwnExtension; isNext: boolean; onReplace: () => void}) => {
  const {own} = useExtensions()
  const [offering, setOffering] = useState(false)
  const [sending, setSending] = useState(false)
  const {busy, error, attempt} = useAttempt()
  const [seen, setShown] = useState<{hash: string; source: string} | null>(null)
  const shown = useStill(seen) // what's new is shown by itself
  const {state, hasRun} = useStill({state: own.state(id), hasRun: own.hasRun(id)})
  const isNew = state.kind === 'new'
  const {nameOf} = useRoomNames()
  const alsoIn = useStill(own.ofRooms.alsoIn(id))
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
      <Named name={name} isNext={isNext} />
      <p role="status">{WORDS[state.kind]}</p>
      <Notes state={state} />
      {!isOn && hasRun && <StillRuns />}
      <Whose from={from} isAdded />
      <ChangeForWhom rooms={rooms} mayBeNoticed={own.answers.rooms(id).length > 0} disabled={busy} isOn={isOn} onChange={chosen => void attempt(async () => own.setRooms(id, chosen))} onOffer={() => setOffering(true)} />
      <Answering key={hash} id={id} name={name} only={rooms?.length === 1 ? rooms[0] : null} />
      {code !== null && <Code source={code} />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="choices">
        <button className="chip" disabled={busy || (isNew && code === null)} onClick={() => void attempt(async () => (isOn ? own.turnOff(id) : own.turnOn(extension, shown?.hash)))}>{isOn ? 'Turn off' : 'Turn on'}</button>
        {state.kind === 'stuck' && <button className="chip" disabled={busy} onClick={() => void attempt(async () => own.turnOff(id))}>Turn off on all devices</button>}
        <button className="chip" disabled={busy} onClick={() => (code === null ? void show() : setShown(null))}>{code === null ? 'Show its code' : 'Hide its code'}</button>
        <button className="chip" onClick={onReplace}>New version</button>
        <button className="chip" disabled={busy} onClick={() => setSending(true)}>Send it to somebody</button>
        <button className="chip" disabled={busy} onClick={() => confirm(`Remove “${name}” from all of your devices?`) && void attempt(async () => own.remove(id))}>Remove</button>
      </div>
      {alsoIn.length > 0 && <p className="quiet">It’s on as one of <Theirs text={alsoIn.map(nameOf).join(', ')} /> too. If you turn off or remove yours, that one goes on there, with the same code.</p>}
      {sending && <Send name={name} load={() => own.code(hash)} onClose={() => setSending(false)} />}
      {offering && <Offer name={name} writer={from?.name ?? null} insteadOf={{id, hash}} load={() => own.code(hash)} onClose={() => setOffering(false)} />}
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
      <h3>Use your extensions on this device too?</h3>
      <p><b>{own.hasFollowed() ? 'The list of your extensions is a new one, so this device asks again.' : 'Each device asks this once.'}</b> If you say yes, this one has all of these, and from then on follows what you turn on, change or turn off on any of your devices. Until then it runs none that you haven’t said yes to here.</p>
      <p>It can’t tell whether the server shows it your newest list. If one is missing here or shouldn’t be on, look at the other device first.</p>
      {list.items.map(extension => ({...extension, isOn: own.isOn(extension)})).map(({id, carried, name, from, rooms, isOn}) => (
        <section key={id}>
          {carried && !codes?.has(id) ? <h3>An extension</h3> : <Named name={carried ? readClaims(codes!.get(id)!).name ?? '' : name} />}
          {carried ? <OfRoom roomId={carried.roomId} /> : <Where rooms={rooms} mayBeNoticed />}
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
export const fillIn = ({drafts}: Pick<ChatApi, 'drafts'>, own: readonly OwnExtension[], {source, from, insteadOf, here}: Pick<Unsent, 'source' | 'from' | 'insteadOf' | 'here'>) => {
  const waiting = drafts.saved(PART).get(PLACE) as Partial<Unsent> | undefined
  if (waiting && isWritten(waiting) && waiting.source !== source && !confirm('There’s other code that you haven’t added yet. Put this in its place?')) return
  const sameName = own.filter(({name}) => name === readClaims(source).name)
  const [before] = sameName.length === 1 ? sameName : []
  drafts.save(PART, PLACE, {source, replacing: before?.id ?? null, rooms: before?.rooms ?? null, from, insteadOf, here} satisfies Unsent)
  location.hash = screenHref(SCREEN, String(Date.now())) // another address each time, for when the page is open already
}
/** In a message that has the code of an extension, such as Claude's answer to a request. With several, there's no telling which one is meant. */
export const InMessage = ({message}: {message: Message}) => {
  const chat = useWholeChat()
  const {own} = useExtensions()
  const [source, another] = useMemo(() => extensionsIn(message.body), [message.body])
  const {senderName, senderId, roomId, trustIssue, body, mine} = message
  const look = () => fillIn(chat, own.list(), {source, here: roomId, from: {name: senderName, id: senderId, mine, encrypted: chat.room(roomId)?.encrypted === true, trustIssue, besides: besidesQuotes(body), original: source}})
  return source !== undefined && another === undefined && <p><button className="chip" onClick={look}>Look at this extension</button></p>
}

/** Code that wasn't added yet. `replacing` is the id of the extension that it's a new version of. */
interface Unsent {
  source: string
  replacing: string | null
  rooms: readonly string[] | null
  /** Kept too, or “in one conversation” would turn into everywhere if achat is closed before one is chosen. Older ones don't have it. */
  forWhom?: ForWhom
  /** Who sent the message that this code is from, and the code as it was there. */
  from?: {name: string; id: string; mine?: boolean; encrypted: boolean; trustIssue: TrustIssue | null; besides?: string | null; isEdited?: boolean; original?: string}
  /** The one of a conversation that this is made from. With both on, the person would have everything twice there. */
  insteadOf?: {roomId: string; id: string}
  /** The conversation that the person came from. */
  here?: string | null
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

const Add = ({unsent, onChange, onDone}: {unsent: Unsent; onChange: (unsent: Unsent) => void; onDone: (added: string | null) => void}) => {
  const {own} = useExtensions()
  const {nameOf, rooms: known} = useRoomNames()
  const {source, replacing, rooms} = unsent
  /** Not once there's other code in its place. */
  const isTheirs = unsent.from?.original === undefined || isMuchLeft(unsent.from.original, source)
  const [from, insteadOf] = isTheirs ? [unsent.from, unsent.insteadOf] : []
  const {busy, error, attempt} = useAttempt()
  const {name, description} = readClaims(source)
  /** What somebody sent begins with what it is. Its code is for reading, and only who wants to change it gets a text box. */
  const [isSent] = useState(() => name !== null && unsent.from?.original === source)
  const [looking, setLooking] = useState(isSent)
  /** As it was before somebody began to change the code on this page. */
  const [unchanged, setUnchanged] = useState<Unsent | null>(null)
  const change = () => {
    setUnchanged(unsent)
    setLooking(false)
  }
  const keepAsItWas = () => {
    onChange(unchanged!)
    setLooking(true)
  }
  const forWhom = unsent.forWhom === 'all' ? 'all' : rooms !== null || unsent.forWhom === 'one' ? 'one' : 'me'
  const [nth, setNth] = useState(0)
  /** The same if it's tried again, or there would be two. */
  const [newId] = useState(() => crypto.randomUUID())
  const isUnverified = useIsUnverified(from)
  const whose = from ? {id: from.id, name: beginningOf(from.name, MOST_OF_NAME), isChanged: from.isEdited === true, isSure: from.encrypted && !from.trustIssue && !isUnverified} : null
  const before = own.list().find(({id}) => id === replacing)
  const isFromAnother = !!whose && !from?.mine && before?.from?.id !== whose.id
  const isElsewhere = useStill(own.asking()?.items.some(each => !each.carried && each.name === name) ?? false)
  const sameName = own.list().filter(each => each.name === name || each.id === replacing)
  const offered = looking && forWhom === 'all' && name !== null ? {name, source, insteadOf: before ? {id: before.id, hash: before.hash} : null} : null
  const offering = useOffer(rooms?.[0] ?? null, offered, nth)
  /** What's being done goes by what was chosen before. */
  const isBusy = busy || offering.isSending
  const here = known.find(({id}) => id === unsent.here)?.id ?? null
  const look = () => attempt(async () => {
    if (!name) throw new Error(NO_NAME)
    setLooking(true)
  })
  /** As it is by now, which can be a newer version. */
  const findTwice = () => own.ofRooms.on().find(({roomId, id}) => roomId === insteadOf?.roomId && id === insteadOf.id && (rooms === null || rooms.includes(roomId)))
  const isTwice = findTwice()
  const turnOn = () => attempt(async () => {
    if (!name) throw new Error(NO_NAME)
    const id = replacing ?? newId
    await own.put({name, source, rooms, from: whose}, id)
    const now = findTwice() // another device can have decided about it meanwhile
    if (now) own.ofRooms.turnOff(now.roomId, {...now, addedBy: ''})
    onDone(id)
  })
  const decision = useRef<HTMLDivElement>(null)
  const cancel = (event: MouseEvent) => {
    onDone(null)
    if (!isSent || routeBefore().roomId === null) return
    dropSecondTap(event) // it would hit something in the conversation
    leaveScreen(event.detail === 0)
  }
  const review = () => (
    <section key="review">
      <div className="to-read">
        <Named name={name!} isNext />
        <p className="quiet">Nothing of it runs until you turn it on.</p>
        {description ? <Claim title="What its author says">{description}</Claim> : <p className="quiet">Its author doesn’t say what it does.</p>}
        <Whose from={whose} />
        {from?.besides && <Claim title="What else that message says"><Theirs text={from.besides} /></Claim>}
        {sameName.length > 0 && <fieldset disabled={isBusy}>
          <legend>You have one with this name.</legend>
          {[...sameName.map(({id}) => ({id, label: 'A new version of the one you have'})), {id: null, label: 'Another one beside it'}].map(({id, label}) => (
            <label key={id}><input type="radio" name="replacing" checked={replacing === id} onChange={() => onChange({...unsent, replacing: id, rooms: (forWhom === 'all' ? unsent : sameName.find(each => each.id === id) ?? unsent).rooms})} />{label}</label>
          ))}
        </fieldset>}
        {before && <p><b>This takes the place of “<Theirs text={before.name} />”, which you have now,</b> on all of your devices.</p>}
        <AskForWhom answer={forWhom} rooms={rooms} here={here} disabled={isBusy} onAnswer={(next, chosen) => {
          setNth(nth + 1)
          onChange({...unsent, forWhom: next, rooms: chosen})
        }} />
        {offered && rooms && <WhatHappens offering={offering} offered={offered} writer={from && !from.mine ? whose!.name : null} />}
        {isTwice && forWhom !== 'all' && <p>The one of “<Theirs text={nameOf(isTwice.roomId)} />” is turned off for you then, or you’d have it twice there.</p>}
        <Code source={source} />
        <div className="then-decide">
          <span>Read it all, then decide.</span>
          <button className="chip" onClick={event => {
            dropSecondTap(event) // “Turn on” can come right under it
            decision.current!.focus()
            decision.current!.scrollIntoView()
          }}>To the end</button>
        </div>
      </div>
      <div className="decision" tabIndex={-1} ref={decision}>{/* With every warning about whose it is, because “To the end” leads here past all the rest. */}
        {isSent && <div className="choices"><button className="chip" disabled={isBusy} onClick={change}>Change the code</button></div>}
        {from?.trustIssue && <p className={from.trustIssue.level === 'warning' ? 'error' : 'quiet'}>{from.trustIssue.text}. Someone else could have made this, the code included.</p>}
        {from?.encrypted && !from.trustIssue && isUnverified && <p><b>You haven’t verified <Theirs text={whose!.name} />.</b> Someone else could have sent this in their name.</p>}
        {from && !from.encrypted && <p className="error"><b>achat can’t tell who wrote this.</b> The conversation it’s from isn’t encrypted, so its server could have changed the code, or sent all of it. Read it before you turn it on, also if it looks like the answer you asked for.</p>}
        {before && isFromAnother && <p className="error"><b>This new version is from somebody else.</b> {before.from ? <>The one you have is from <Theirs text={before.from.name} /> <small><Theirs text={before.from.id} /></small></> : 'The one you have isn’t from a message of theirs, as far as achat knows.'}</p>}
        {isElsewhere && <p><b>You have one with this name on another device.</b> This one doesn’t follow your extensions yet. Answer that further down first, or you may have it twice.</p>}
        <Danger />
        {(error || offering.error) && <p className="error" role="alert">{error || offering.error}</p>}
        <div className="answers">
          {isSent ? <button className="secondary" disabled={isBusy} onClick={cancel}>Cancel</button> : <button className="secondary" disabled={isBusy} onClick={() => setLooking(false)}>Back</button>}
          {forWhom === 'all' ? <OfferButton offering={offering} onSent={() => onDone(null)} />
            : <button className="primary" disabled={isBusy || (forWhom === 'one' && rooms === null)} onClick={() => void turnOn()}>Turn on</button>}
        </div>
      </div>
    </section>
  )
  const write = () => (
    <section key="write">
      <Heading isNext>{replacing ? 'A new version' : isSent ? 'Change the code' : 'Add an extension'}</Heading>
      <CodeField source={source} onChange={changed => onChange({...unsent, source: changed, ...(changed.trim() ? {from: unsent.from && {...unsent.from, isEdited: true}} : {from: undefined, insteadOf: undefined})})} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={unchanged ? keepAsItWas : cancel}>{unchanged ? 'Leave it as it was' : 'Cancel'}</button>
        <button className="primary" disabled={!source.trim()} onClick={() => void look()}>Next</button>
      </div>
    </section>
  )
  return looking ? review() : write()
}

/** One of a conversation that's on. The conversation may not have it any more, or the person may have left, so it can be turned off
 *  here too. */
const InRoom = ({carried}: {carried: NonNullable<OwnExtension['carried']>}) => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const {error, attempt} = useAttempt()
  const [name, setName] = useState('')
  const {roomId} = carried
  const extension = {...carried, addedBy: ''}
  const id = own.ofRooms.idOf(roomId, carried)
  const hash = own.whole().find(each => each.id === id)?.hash
  useEffect(() => {
    let left = false
    if (hash) void own.code(hash).then(source => left || setName(readClaims(source ?? '').name ?? ''))
    return () => { left = true }
  }, [own, hash])
  const state = useStill(own.ofRooms.state(roomId, extension))
  return (
    <section>
      {name ? <Named name={name} /> : <h3>An extension of a conversation</h3>}
      <p role="status">{WORDS[state.kind === 'starting' ? 'on' : state.kind]}</p>
      <Notes state={state} />
      <p className="quiet">For everybody in <Theirs text={nameOf(roomId)} /> who turns it on, for as long as the conversation has it.{['on', 'own', 'starting'].includes(state.kind) && own.answers.rooms(own.ofRooms.worksAs(roomId, extension)).includes(roomId) && ' It answers by itself there.'}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="choices">
        <button className="chip" aria-label={`Turn off the extension of ${nameOf(roomId)}`} onClick={() => void attempt(async () => own.ofRooms.turnOff(roomId, extension))}>Turn off</button>
        <a className="chip" href={panelHref(roomId, PANEL)}>See it in the conversation</a>
      </div>
    </section>
  )
}

export const OwnExtensions = () => {
  const {safe} = useExtensions()
  const {drafts} = useWholeChat()
  const {own, readable, asking, list, inRooms} = useOwn()
  const [unsent, setUnsent] = useKept<Unsent>(PART, PLACE, isWritten)
  const inOrder = useOrder(list)
  const roomsInOrder = useOrder(inRooms.map(carried => ({id: own.ofRooms.idOf(carried.roomId, carried), carried})))
  /** What takes the focus once somebody is done: the one they've added, or the button for adding if they didn't. */
  const [next, setNext] = useState<{added: string | null} | null>(null)
  /** Counts, because each starts anew, with nothing of the one before. */
  const [nth, setNth] = useState(0)
  const begin = (started: Unsent) => {
    if (unsent && isWritten(unsent) && !confirm('Forget the code that you haven’t added yet?')) return
    setNext(null)
    setNth(nth + 1)
    setUnsent(started)
  }
  const add = unsent && <Add key={`adding ${nth}`} unsent={unsent} onChange={setUnsent} onDone={added => {
    setNext({added})
    const kept = drafts.saved(PART).get(PLACE)
    if (kept === undefined || JSON.stringify(kept) === JSON.stringify(unsent)) setUnsent(null) // or it's another one that came meanwhile
  }} />
  return (
    <div className="extensions" {...useSettled<HTMLDivElement>()}>
      {add || <p>An extension is a small program that changes achat. {asking ? 'What you turn on counts only on this device until you’ve answered below.' : 'What you turn on here is on for you, on all of your devices.'}{!list.length && !inRooms.length && !asking && readable && ' You have none.'}</p>}
      {asking && <Asked key={JSON.stringify(asking)} list={asking} />}
      {!unsent && <button className="secondary" autoFocus={next?.added === null} onClick={() => begin({source: '', replacing: null, rooms: null, here: routeBefore().roomId})}>Add an extension</button>}
      {inOrder.map(extension => <One key={extension.id} extension={extension} isNext={next?.added === extension.id} onReplace={() => begin({source: '', replacing: extension.id, rooms: extension.rooms})} />)}
      {roomsInOrder.map(({id, carried}) => <InRoom key={id} carried={carried} />)}
      <div className="after">{/* In here, what comes and goes by itself keeps nothing above from being tapped. */}
        <p className="quiet"><SafeStart safe={safe} /></p>
        {safe && list.some(own.isOn) && <p className="quiet">Notifications still look as your extensions wanted.</p>}
        <Untold />
      </div>
    </div>
  )
}

export const OwnSetting = () => {
  const {safe} = useExtensions()
  const {own, list, inRooms} = useOwn()
  const on = list.filter(({id}) => own.state(id).kind === 'on').length + (safe ? 0 : inRooms.length)
  return (
    <SettingsSection title="Extensions">
      <p>Small programs that change achat for you, on all of your devices.{on > 0 && ` ${on} ${on === 1 ? 'is' : 'are'} on.`}</p>
      <a className="chip" href={screenHref(SCREEN)}>{list.length + inRooms.length ? 'Show' : 'Add one'}</a>
    </SettingsSection>
  )
}

/** Under one that's on in a conversation, on a device that doesn't follow the person's list. Their yes was for that one only: they haven't
 *  seen the code of the others. Below the buttons, because the list can arrive late. Said to screen readers, who hear nothing else of it. */
export const OnlyHere = () => {
  const {asking} = useOwn()
  return (
    <div aria-live="polite">
      {asking && <Settled>
        <div className="asked">
          <p><b>Your yes counts only on this device for now.</b> It doesn’t follow your extensions yet. Look at them once, and from then on it does.</p>
          <a className="chip" href={screenHref(SCREEN)}>Look at your extensions</a>
        </div>
      </Settled>}
    </div>
  )
}

export const OwnNotice = () => {
  const {own, asking, isPutOff} = useOwn()
  return asking && !isPutOff && <a className="undecided-extension" href={screenHref(SCREEN)}>{own.hasFollowed() ? 'You have other extensions by now' : 'This device doesn’t have your extensions yet'}<b>Look at them once</b></a>
}
