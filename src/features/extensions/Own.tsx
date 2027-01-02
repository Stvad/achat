import {useEffect, useMemo, useState, type MouseEvent} from 'react'
import {choose, useAsk, type Answer} from '@/app/ask'
import {useChatData, useExtensions, useStill, useWholeChat, type StateOfOne} from '@/app/context'
import {leaveScreen, leaveTo} from '@/app/leave'
import {hrefBefore, panelHref, routeBefore, screenHref} from '@/app/route'
import {SettingsSection} from '@/app/SettingsSection'
import {dropSecondTap, Settled, useSettled} from '@/app/settled'
import {useLasting} from '@/app/useLasting'
import type {ChatApi, OwnExtension, OwnExtensionList} from '@/chat/api'
import {checkSize, LARGE, Larger} from '../../../shared/codeFile'
import {isSameName, keyOfName, readClaims} from '../../../shared/extension'
import {listed} from '../listed'
import {useRoomNames} from '../roomNames'
import {useAttempt} from '../useAttempt'
import {plainly} from '../whom'
import {Answering} from './Answering'
import {ChangeForWhom, Where} from './ForWhom'
import {aboutTheirs, Code, CodeField, Danger, Heading, isInUse, LOOK, lookHref, Named, NO_NAME, NotKept, Notes, OFF, offLabelOf, PANEL, SafeStart, SCREEN, stateOfTheirs, statusOf, StillRuns, StillWaiting, Theirs, Whose, WORDS} from './Shown'
import {Offer} from './Offer'
import {Send} from './Send'
import {Back} from './Back'
import {ASKED, mineOf, Review, type Proposal} from './Review'
import {EndsThen} from './Update'
import {inTime, SOON_MS} from './inTime'
import {useHavingOther, useKnownRooms} from './useCodes'
import {Pictures} from './Pictures'
import {AllThatCame, AsksNow} from './Taking'
import {Progress, useTransfer} from './transfer'
import {unsentCode, useUnsentCode} from './unsent'
import {useOrder} from './useOrder'
import {useOwnPictures} from './usePictures'
import {dayOfMessage} from './versions'
import {CodeId} from './ShowCodeId'

export {SCREEN}
/** Where code waits that isn't added yet. */
const PLACE = 'own'

/** Again whenever the account's list changes, too. It stays what it is during a tap, because buttons stand below all of it. */
const useOwn = () => {
  const {own} = useExtensions()
  const all = useChatData(chat => ({
    own, readable: chat.ownExtensions.list() !== undefined, asking: own.asking(), isUntold: own.isUntold(), isPutOff: own.isPutOff(), list: own.list(),
  }), [own, own.whole()])
  return useStill({...all, inRooms: own.ofRooms.on()})
}

/** Mostly it's told a moment later. Until then it may not even take room, or everything below would jump at each start. */
const UNTOLD_MS = 3000

/** Below all else, because it can come and go while somebody is about to tap something. */
export const Untold = () => {
  const {readable, isUntold, asking} = useOwn()
  const isLate = useStill(useLasting(isUntold, UNTOLD_MS))
  return isUntold && isLate && <p className="quiet untold">{asking ? 'This device doesn’t use your extensions yet. What you change here stays on this device.' : readable ? 'Your other devices don’t have your latest changes yet. achat sends them as soon as it can.'
    : 'For now, what you change here stays on this device. Your other devices get it once achat is online and you’ve entered your recovery key here, in Settings under “Recovery”.'}</p>
}

const OfRoom = ({roomId}: {roomId: string}) => {
  const {nameOf} = useRoomNames()
  return <p className="quiet">Only in <Theirs text={nameOf(roomId)} />, where each person decides whether to turn it on</p>
}

/** One of their own, in one of the places where they have it. */
const One = ({extension, extension: {id, name, from, rooms, hash}, nth, onReplace}: {extension: OwnExtension; /** Which of several in the same place it is. */ nth: string; onReplace: (source: string) => void}) => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const [offering, setOffering] = useState(false)
  const [sending, setSending] = useState(false)
  const {busy, error, failure, attempt} = useAttempt()
  const large = failure?.thrown instanceof Larger ? failure.thrown.size : null
  const [seen, setShown] = useState<{hash: string; source: string} | null>(null)
  const shown = useStill(seen) // what's new is shown by itself
  const {state, hasRun, isAsking} = useStill({state: own.state(id), hasRun: own.hasRunOther(id), isAsking: own.versionsOf(name).length > 1}) // either would choose a version for all places
  const isNew = state.kind === 'new'
  const pictures = useOwnPictures(extension)
  const isOn = !OFF.includes(state.kind)
  const code = shown?.hash === hash ? shown.source : null
  const transfer = useTransfer()
  /** It may not be on this device, such as a large one that nobody has looked at here. */
  const read = async (most = LARGE) => await own.code(hash) ?? await transfer.follow(following => own.get(extension, {...following, most}))
  const show = (most?: number) => attempt(async () => setShown({hash, source: await read(most)}))
  const edit = () => attempt(async () => onReplace(await read()))
  // It can only be turned on once its code is there to look at.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (isNew) void show() }, [isNew, hash])
  return (
    <section>
      <h4>{rooms ? <Theirs text={rooms.map(nameOf).join(', ')} /> : 'Everywhere in achat'}{nth}</h4>
      <p role="status">{WORDS[state.kind]}</p>
      <Notes state={state} />
      {hasRun && <StillRuns isNewer={isOn} />}
      <Whose from={from} isAdded />
      <Pictures pictures={pictures} />
      {isAsking ? <Where rooms={rooms} mayBeNoticed={own.answers.rooms(id).length > 0} /> : <ChangeForWhom rooms={rooms} mayBeNoticed={own.answers.rooms(id).length > 0} disabled={busy} isOn={isOn} onChange={chosen => void attempt(async () => own.setRooms(id, chosen))} onOffer={() => setOffering(true)} />}
      <Answering key={hash} id={id} name={name} only={rooms?.length === 1 ? rooms[0] : null} />
      {code !== null && <Code source={code} isFolded={isNew} mayFold />}
      {code !== null && <CodeId source={code} />}
      <Progress transfer={transfer} />
      {error && <p className={large === null ? 'error' : 'quiet'} role="alert">{error} {large !== null && <button className="chip" disabled={busy} onClick={() => void show(large)}>Download</button>}</p>}
      <div className="choices">
        {(isOn || !isAsking) && <button className="chip" disabled={busy || (isNew && code === null)} onClick={() => void attempt(async () => (isOn ? own.turnOff(id) : own.turnOn(extension, shown?.hash)))}>{isOn ? 'Turn off' : 'Turn on'}</button>}
        {state.kind === 'stuck' && <button className="chip" disabled={busy} onClick={() => void attempt(async () => own.turnOff(id))}>Turn off on all my devices</button>}
        {code === null && <button className="chip" disabled={busy} onClick={() => void show()}>Show code</button>}
        <button className="chip" disabled={busy} onClick={() => void edit()}>Edit the code</button>
        <Back id={id} />
        <button className="chip" disabled={busy} onClick={() => setSending(true)}>Send a copy</button>
      </div>
      {own.previous(id) && <EndsThen id={id} isBack />}
      {sending && <Send name={name} pictures={pictures} load={() => own.code(hash)} onClose={() => setSending(false)} />}
      {offering && <Offer name={name} writer={from?.name ?? null} pictures={pictures} load={() => own.code(hash)} onClose={() => setOffering(false)} />}
    </section>
  )
}

/** What the account has, on a device where the person hasn't agreed to it. */
const Asked = ({list}: {list: OwnExtensionList}) => {
  const {own} = useExtensions()
  const {busy, error, attempt} = useAttempt()
  const [found, setCodes] = useState<ReadonlyMap<string, string> | null>(null)
  const codes = useStill(found)
  /** Why the others couldn't be had. */
  const [failures, setFailures] = useState<ReadonlyMap<string, Error>>(new Map())
  const transfer = useTransfer()
  const [getting, setGetting] = useState<string | null>(null)
  /** Of a large one that they haven't asked for, only the size. */
  const look = (wanted?: string, sizeOfWanted = LARGE) => attempt(async () => {
    const [read, failed] = [new Map<string, string>(codes), new Map<string, Error>()]
    for (const extension of list.items.filter(({id}) => !read.has(id))) {
      setGetting(extension.id)
      await transfer.follow(following => own.codeAsked(extension, {...following, most: extension.id === wanted ? sizeOfWanted : LARGE}))
        .then(source => read.set(extension.id, source), (why: Error) => failed.set(extension.id, why))
    }
    setFailures(failed)
    setCodes(read)
  })
  // Only the first time. Another list gets a component of its own.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void look(), [])
  return (
    <div className="asked" id={ASKED}>
      <h3>Use your extensions on this device too?</h3>
      <p><b>{own.hasFollowed() ? 'Your list of extensions was reset, so this device asks again.' : 'Each device asks this once.'}</b> If you say yes, this device gets all of these, and from then on everything you change on any of your devices. {own.hasFollowed() ? 'Until you decide, what’s on here stays on.' : 'Until then it runs only what you’ve turned on here.'}</p>
      <p>achat can’t check whether the server shows your latest list. If one is missing, or is on that shouldn’t be, look at your other device first.</p>
      {list.items.map(extension => ({...extension, isOn: own.isOn(extension), whose: own.takesFrom(extension)})).map(({id, carried, name, from, rooms, isOn, whose}) => (
        <section key={id}>
          {carried && !codes?.has(id) ? <h3>An extension</h3> : <Named name={carried ? readClaims(codes!.get(id)!).name ?? '' : name} />}
          {carried ? <OfRoom roomId={carried.roomId} /> : <Where rooms={rooms} mayBeNoticed />}
          <Whose from={from} isAdded />
          {!isOn && <p>{WORDS.off}</p>}
          {isOn && whose && <p><b>New versions by <Theirs text={whose.join(', ')} /> run without asking you, before you’ve seen them.</b></p>}
          {codes?.has(id) ? <Code source={codes.get(id)!} isFolded /> : <p className="quiet">{busy ? <>Loading its code…{getting === id && <Progress transfer={transfer} />}</> : <>{failures.get(id)?.message} It stays off here until you’ve seen its code. <button className="chip" onClick={() => {
            const why = failures.get(id)
            void (why instanceof Larger ? look(id, why.size) : look())
          }}>{failures.get(id) instanceof Larger ? 'Download' : 'Try again'}</button></>}</p>}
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

/** For a button. */
const MOST_IN_BUTTON = 30
const nameIn = (source: string) => plainly(readClaims(source).name ?? '', MOST_IN_BUTTON)
/** Whether it would be lost: a person wrote or changed it, or it isn't where it came from any more. */
const isNowhereElse = ({from, ...unsent}: Partial<Unsent>) => isWritten(unsent) && !unsent.isUntouched && (unsent.source !== from?.original || from?.isOnlyHere === true)
/** What is lost with code that somebody wrote and hasn't added. */
const whatWaits = ({source, from}: Pick<Unsent, 'source' | 'from'>) => {
  const name = nameIn(source)
  if (from && from.original === source) return `${name ? `“${name}”` : 'An extension'} isn’t added yet, and the chat it’s from has lost its code. It’s gone then.`
  const which = name ? `“${name}”` : from ? 'an extension' : 'code for an extension'
  return `You’ve ${from ? 'changed' : 'written'} ${which} and haven’t added it yet. ${from ? 'Your changes are' : 'What you wrote is'} lost then.`
}
/** In place of code that waits, which is on the same page. `unread` is what can't be read from the device. */
const mayTakeItsPlace = async (waiting: Unsent | 'unread', next: string): Promise<Answer> => {
  const other = nameIn(next)
  if (waiting === 'unread') return choose({
    title: other ? `Open “${other}” instead of the code that you haven’t added yet?` : 'Open this code instead of the one that you haven’t added yet?',
    about: ['achat can’t read that right now, so it can’t show you what it is. It’s lost then.'], yes: other ? `Open ${other}` : 'Open this one', isForGood: true,
  })
  const mine = nameIn(waiting.source)
  const areNamed = !!other && !!mine && other !== mine
  return choose({
    title: areNamed ? `Open “${other}” instead of “${mine}”?` : other ? `Open this “${other}” instead of yours?` : 'Open this code instead of yours?', about: [whatWaits(waiting)],
    yes: areNamed ? `Open ${other}` : 'Open this one', no: areNamed ? `Go on with ${mine}` : 'Go on with yours', isForGood: true,
  })
}

/** Opens the page with this code filled in, and who it's from, to change it or for more chats. Nothing is on until the person has seen it there. */
export const fillIn = async ({drafts}: Pick<ChatApi, 'drafts'>, own: readonly OwnExtension[], {source, from, pictures, here: cameFrom, onlyIn, isToEdit}: Pick<Unsent, 'source' | 'from' | 'pictures' | 'here' | 'onlyIn' | 'isToEdit'>) => {
  const unsent = unsentCode(drafts)
  const now = unsent.now(PLACE) as Partial<Unsent> | 'later' | undefined
  const here = location.hash
  const waiting = now === 'later' ? await inTime(unsent.fetch(PLACE), SOON_MS).then(found => found as Partial<Unsent> | undefined, () => 'unread' as const) : now
  if (location.hash !== here) return
  if (waiting && (waiting === 'unread' || (isNowhereElse(waiting) && waiting.source !== source))) {
    const answer = await mayTakeItsPlace(waiting as Unsent | 'unread', source)
    if (answer === 'no' && waiting !== 'unread') location.hash = screenHref(SCREEN)
    if (answer !== 'yes') return
  }
  unsent.save(PLACE, {source, replacing: null, rooms: onlyIn === undefined ? mineOf(own, readClaims(source).name)?.rooms ?? null : null, from, ...(pictures?.length && {pictures}), here: cameFrom, ...(onlyIn !== undefined && {onlyIn}), ...(isToEdit && {isToEdit})} satisfies Unsent)
  location.hash = screenHref(SCREEN, String(Date.now())) // another address each time, for when the page is open already
}

/** Code that wasn't added yet. */
interface Unsent extends Proposal {
  /** It begins with the code, and not with what it is. */
  isToEdit?: true
  /** It's as it was when they began, and they have it. */
  isUntouched?: true
}
const isWritten = ({source, replacing, rooms}: Partial<Unsent>) =>
  typeof source === 'string' && source.trim() !== '' && (replacing === null || typeof replacing === 'string') && (rooms === null || Array.isArray(rooms))

const Add = ({unsent, onChange, onKept, onDone}: {unsent: Unsent; onChange: (unsent: Unsent) => void; onKept: () => void; onDone: (added: string | null) => void}) => {
  const {source, replacing} = unsent
  const {name} = useMemo(() => readClaims(source), [source])
  /** What somebody sent begins with what it is. Its code is for reading, and only who wants to change it gets a text box. */
  const [isSent] = useState(() => name !== null && unsent.from?.original === source && !unsent.isToEdit)
  const [looking, setLooking] = useState(isSent)
  const {error, attempt} = useAttempt()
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
  const look = () => attempt(async () => {
    if (!name) throw new Error(NO_NAME)
    checkSize(source)
    setLooking(true)
  })
  const cancel = (event: MouseEvent) => {
    onDone(null)
    const {roomId, screen} = routeBefore()
    if (screen !== LOOK && !(isSent && roomId !== null)) return
    dropSecondTap(event) // it would hit something in the conversation
    if (screen === LOOK) leaveTo(hrefBefore())
    else leaveScreen(event.detail === 0)
  }
  if (looking) return <Review name={name!} proposal={unsent} isSent={isSent} onEdit={change} back={isSent ? null : () => setLooking(false)} onLeave={cancel} onChange={onChange} onKept={onKept} onDone={onDone} onShared={() => onDone(null)} />
  return (
    <section key="write">
      <Heading isNext>{replacing || unsent.from ? 'Edit the code' : 'Add an extension'}</Heading>
      <CodeField source={source} onChange={changed => onChange({...unsent, source: changed, isUntouched: undefined, ...(changed.trim() ? {from: unsent.from && {...unsent.from, isEdited: true}} : {from: undefined})})} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={unchanged ? keepAsItWas : cancel}>{!unchanged ? 'Cancel' : source === unchanged.source ? 'Back' : 'Undo my changes'}</button>
        <button className="primary" disabled={!source.trim()} onClick={() => void look()}>Next</button>
      </div>
    </section>
  )
}

/** One of a conversation that's on. The conversation may not have it any more, or the person may have left, so it can be turned off
 *  here too. */
const InRoom = ({carried}: {carried: NonNullable<OwnExtension['carried']>}) => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const {error, attempt} = useAttempt()
  const {roomId} = carried
  const now = own.ofRooms.now(carried)
  // Together, or a tap could be about another version than the words on the button.
  const {extension, state} = useStill({extension: now, state: own.ofRooms.state(roomId, now)})
  const theirs = stateOfTheirs(state)
  const label = offLabelOf(state)
  return (
    <section>
      <h4><Theirs text={nameOf(roomId)} /></h4>
      <p role="status">{state.kind === 'starting' ? WORDS.on : statusOf(state)}</p>
      <Notes state={theirs} />
      <p className="quiet">In <Theirs text={nameOf(roomId)} />, shared with everyone there.{['on', 'own', 'starting'].includes(theirs.kind) && own.answers.rooms(own.ofRooms.worksAs(roomId, extension)).includes(roomId) && ' Replies by itself there.'}{own.ofRooms.taking.people(roomId, carried) && ' Updates without asking.'}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="choices">
        <button className="chip" aria-label={`${label}${label === 'Turn off' ? '' : label === 'No, thanks' ? ': leave off' : ':'} the extension from ${nameOf(roomId)}`} onClick={() => void attempt(async () => own.ofRooms.turnOff(roomId, extension))}>{label}</button>
        <a className="chip" href={panelHref(roomId, PANEL)}>Open in <Theirs text={nameOf(roomId)} /></a>
      </div>
    </section>
  )
}

/** All that they have with one name. Without a name, as long as its code isn't here, it's one place of a chat's. */
interface Group {
  key: string
  name: string
  own: readonly OwnExtension[]
  rooms: readonly {id: string; carried: NonNullable<OwnExtension['carried']>}[]
}
export const inGroups = (list: readonly OwnExtension[], inRooms: readonly NonNullable<OwnExtension['carried']>[], {nameOf, whole, ofRooms: {idOf}}: ReturnType<typeof useExtensions>['own']): readonly Group[] => {
  const rooms = inRooms.map(carried => {
    const id = idOf(carried.roomId, carried)
    const decision = whole().find(each => each.id === id)
    return {id, carried, name: decision ? nameOf(decision) : ''}
  })
  const all = [...list, ...rooms]
  return all.filter((each, i) => all.findIndex(({name}) => isSameName(name, each.name)) === i || !each.name).map(({id, name}) => {
    const isIt = (each: {id: string; name: string}) => each.id === id || isSameName(each.name, name)
    return {key: name ? keyOfName(name) : id, name, own: list.filter(isIt), rooms: rooms.filter(isIt)}
  })
}

/** One place where they have it, and how it is there. */
interface OnePlace {
  kind: StateOfOne['kind']
  rooms: readonly string[] | null
  isShared: boolean
}
const WORKING = ['on', 'own', 'starting']
const troubleOf = <Of extends Pick<OnePlace, 'kind'>>(places: readonly Of[]) => places.find(({kind}) => !OFF.includes(kind) && !WORKING.includes(kind))
/** Why it doesn't work where it's on, if that's so. */
export const troubleIn = (places: readonly Pick<OnePlace, 'kind'>[]): string => {
  const trouble = troubleOf(places)
  return trouble ? WORDS[trouble.kind] : ''
}
/** Where it works, and why it doesn't elsewhere. */
export const saysWhere = (places: readonly OnePlace[], nameOf: (roomId: string) => string): string => {
  const on = places.filter(({kind}) => WORKING.includes(kind))
  const namesOf = (isShared: boolean) => listed([...new Set(on.filter(each => each.isShared === isShared).flatMap(each => each.rooms ?? []))].map(nameOf))
  const [mine, shared] = [on.some(each => !each.rooms) ? 'everywhere' : namesOf(false) && `in ${namesOf(false)}`, namesOf(true)]
  const trouble = troubleOf(places)
  return [on.length > 0 && `On ${mine ? `${mine}${shared && `, and shared with ${shared}`}` : `in ${shared}`}.`,
    trouble ? `${on.length ? `${trouble.rooms ? `In ${listed(trouble.rooms.map(nameOf))}` : 'Everywhere'}: ` : ''}${WORDS[trouble.kind]}` : !on.length && WORDS[places[0].kind]].filter(Boolean).join(' ')
}

/** From two on. */
const NUMBERS = ['two', 'three', 'four']
/** Tells two of their own apart that are for the same places. */
const nthOf = (list: readonly OwnExtension[], {id, rooms}: OwnExtension) => {
  const alike = list.filter(each => JSON.stringify(each.rooms) === JSON.stringify(rooms))
  return alike.length > 1 ? ` (${alike.findIndex(each => each.id === id) + 1})` : ''
}
/** From before a yes counted for all places, or after two devices decided differently. */
export const WhichVersion = ({name, list, onChosen}: {name: string; list: readonly OwnExtension[]; onChosen?: (one: OwnExtension) => void}) => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const {busy, error, attempt} = useAttempt()
  const versions = useStill(own.versionsOf(name))
  if (versions.length < 2) return null
  const hasOneOwn = versions.filter(({carried}) => !carried).length === 1
  return (
    <div className="asked" role="group" aria-label="Which version?">
      <p><b>You have {NUMBERS[versions.length - 2] ?? versions.length} versions of this. Which one do you want?</b> Until you choose, each goes on where it is.</p>
      <div className="choices">{versions.map(({id, hash, carried, rooms, from}, i) => (
        <button key={id} className="chip" disabled={busy} onClick={event => {
          dropSecondTap(event)
          void attempt(async () => {
            await own.agree(id, hash)
            onChosen?.(own.versionsOf(name).find(each => own.isSameVersion(each.hash, hash)) ?? versions[i]) // the one they pressed can be gone, if another has its places
          })
        }}>{carried ? <><Theirs text={nameOf(carried.roomId)} />’s</> : hasOneOwn ? 'Yours' : rooms ? <>Yours in <Theirs text={rooms.map(nameOf).join(', ')} /></> : 'Yours, everywhere'}{!carried && nthOf(list, versions[i])}{dayOfMessage(from) !== null && `, from ${dayOfMessage(from)}`}</button>
      ))}</div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

/** One line for each name: where it's on. The rest is behind it. */
const Line = ({group: {name, own: list, rooms}, isNext, onReplace}: {group: Group; isNext: boolean; onReplace: (extension: OwnExtension, source: string) => void}) => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const ask = useAsk()
  const {busy, error, attempt} = useAttempt()
  const settled = useSettled<HTMLDivElement>() // what goes brings the next place under the finger
  const places = useStill([
    ...list.map(each => ({kind: own.state(each.id).kind, rooms: each.rooms, isShared: false})),
    ...rooms.map(({carried}) => ({kind: stateOfTheirs(own.ofRooms.state(carried.roomId, own.ofRooms.now(carried))).kind, rooms: [carried.roomId], isShared: true})),
  ])
  const [isAsking] = useState(() => places.some(({kind}) => ['new', 'waiting', 'stuck'].includes(kind)))
  const [pressed, setOpen] = useState<boolean | null>(null)
  const isOpen = pressed ?? (isNext || isAsking)
  /** Chats where theirs is on in place of the chat's. */
  const instead = own.placesOf(name).flatMap(({carried, isOn}) => {
    const theirs = carried && !isOn && list.find(each => own.isOn(each) && (each.rooms?.includes(carried.roomId) ?? true))
    return theirs ? [{carried, theirs}] : []
  })
  const havingOther = useHavingOther(instead.map(({carried, theirs: {hash}}) => ({carried, hash})))
  const remove = async () => {
    const about = rooms.length ? 'It also stops for you in the chats where you have it. The others there keep it.' : 'It stops working for you. To have it again, you’d have to add it anew.'
    if (await ask({title: `Remove “${plainly(name)}” from all your devices?`, about: [about], yes: 'Remove', isForGood: true})) await attempt(async () => own.removeAll(name))
  }
  return (
    <section>
      <Heading isNext={isNext}><button className="extension-line" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
        <span>{name ? <>“<Theirs text={name} />”</> : 'An extension'}</span><small><Theirs text={saysWhere(places, nameOf)} /></small>
      </button></Heading>
      {isOpen && <div className="extension-places" {...settled}>
        {name && <WhichVersion name={name} list={list} />}
        {rooms.map(({id, carried}) => <AsksNow key={id} roomId={carried.roomId} id={carried.id} name={name} />)}
        {list.map(extension => <One key={extension.id} extension={extension} nth={nthOf(list, extension)} onReplace={source => onReplace(extension, source)} />)}
        {rooms.map(({id, carried}) => <InRoom key={id} carried={carried} />)}
        {instead.filter(({carried}) => havingOther.includes(carried.roomId)).map(({carried, carried: {roomId, id}, theirs}) => <p key={`${roomId} ${id}`} className="quiet">“<Theirs text={nameOf(roomId)} />” has another version. {WORKING.includes(own.state(theirs.id).kind) ? 'Yours goes on there.' : aboutTheirs(own.state(theirs.id))} <a className="chip" href={lookHref(roomId, own.ofRooms.now(carried).eventId)}>See what changed</a></p>)}
        {error && <p className="error" role="alert">{error}</p>}
        {list.length > 0 && <div className="choices"><button className="chip" disabled={busy} onClick={() => void remove()}>Remove</button></div>}
      </div>}
    </section>
  )
}

/** `argument` is the id of one of theirs whose line is open from the start. */
export const OwnExtensions = ({argument}: {argument: string | null}) => {
  const {safe} = useExtensions()
  const {drafts} = useWholeChat()
  const {own, readable, asking, list, inRooms} = useOwn()
  useEffect(() => void own.ofRooms.look(), [own])
  useKnownRooms(inRooms)
  const waiting = useUnsentCode<Unsent>(PLACE, isWritten)
  const {value: unsent, set: setUnsent, isKept} = waiting
  const groups = useOrder(inGroups(list, inRooms, own).map(group => ({...group, id: group.key})))
  /** What takes the focus once somebody is done: the one they've added, or the button for adding if they didn't. */
  const [next, setNext] = useState<{added: string | null} | null>(null)
  /** Counts, because each starts anew, with nothing of the one before. */
  const [nth, setNth] = useState(0)
  const ask = useAsk()
  /** What they have by now, though its page is still there. */
  const [inUse, setInUse] = useState<Unsent | null>(null)
  const begin = async (started: Unsent) => {
    if (unsent === undefined) return
    if (unsent && unsent !== inUse && isNowhereElse(unsent) && !(await ask({title: 'Start over with other code?', about: [whatWaits(unsent)], yes: 'Start over', isForGood: true}))) return
    setNext(null)
    setNth(nth + 1)
    setUnsent(started)
  }
  /** Or it's another one that came meanwhile. */
  const isWhatWaits = () => {
    const kept = unsentCode(drafts).now(PLACE)
    return kept === undefined || kept === unsent || JSON.stringify(kept) === JSON.stringify(unsent)
  }
  const add = unsent && <Add key={`adding ${nth}`} unsent={unsent} onChange={setUnsent} onKept={() => {
    setInUse(unsent)
    if (isWhatWaits()) unsentCode(drafts).save(PLACE, null)
  }} onDone={added => {
    setNext({added})
    if (isWhatWaits()) setUnsent(null)
  }} />
  return (
    <div className="extensions" {...useSettled<HTMLDivElement>()}>
      {unsent && !isKept && <NotKept />}
      {unsent === undefined && <StillWaiting {...waiting} />}
      {add || <p>An extension is a small program that changes how achat looks and works. {asking ? 'What you turn on stays on this device until you’ve decided below.' : 'What you turn on here is on for you on all your devices.'}{!list.length && !inRooms.length && !asking && readable && ' You don’t have any yet.'}</p>}
      <AllThatCame />
      {asking && <Asked key={JSON.stringify(asking)} list={asking} />}
      {unsent === null && <button className="secondary" autoFocus={next?.added === null} onClick={() => void begin({source: '', replacing: null, rooms: null, here: routeBefore().roomId})}>Add an extension</button>}
      {groups.map(group => <Line key={group.key} group={group} isNext={group.own.some(({id}) => id === (next ? next.added : argument))} onReplace={({id, rooms}, source) => void begin({source, replacing: id, rooms, isUntouched: true})} />)}
      <div className="after">{/* In here, what comes and goes by itself keeps nothing above from being tapped. */}
        <p className="quiet"><SafeStart safe={safe} /></p>
        {safe && list.some(own.isOn) && <p className="quiet">Your extensions may still change how notifications look.</p>}
        <Untold />
      </div>
    </div>
  )
}

export const OwnSetting = () => {
  const {safe} = useExtensions()
  const {own, list, inRooms} = useOwn()
  useKnownRooms(inRooms)
  const on = inGroups(list, inRooms, own).filter(({own: ones, rooms}) => ones.some(({id}) => own.state(id).kind === 'on')
    || (!safe && rooms.some(({carried}) => isInUse(own.ofRooms.state(carried.roomId, own.ofRooms.now(carried)))))).length
  return (
    <SettingsSection title="Extensions">
      <p>Small programs that change how achat looks and works.{on > 0 && ` ${on} ${on === 1 ? 'is' : 'are'} on.`}</p>
      <a className="chip" href={screenHref(SCREEN)}>{list.length + inRooms.length ? 'Open' : 'Add one'}</a>
    </SettingsSection>
  )
}

/** Under one that's on in a conversation, on a device that doesn't follow the person's list. Their yes was for that one only: they haven't
 *  seen the code of the others. Below the buttons, because the list can arrive late. Said to screen readers, who hear nothing else of it. */
export const OnlyHere = () => {
  const {asking, isPutOff} = useOwn()
  return (
    <div aria-live="polite">
      {asking && !isPutOff && <Settled>
        <div className="asked">
          <p><b>This is on only on this device for now,</b> because it doesn’t use your extensions yet.</p>
          <a className="chip" href={screenHref(SCREEN)}>Review them</a>
        </div>
      </Settled>}
    </div>
  )
}

export const OwnNotice = () => {
  const {own, asking, isPutOff} = useOwn()
  return asking && !isPutOff && <a className="undecided-extension" href={screenHref(SCREEN)}>{own.hasFollowed() ? <>Your list of extensions was reset<b>Review it</b></> : <>Your extensions aren’t on this device yet<b>Review them</b></>}</a>
}
