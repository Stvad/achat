import {Fragment, useEffect, useState, type MouseEvent} from 'react'
import {useAsk} from '@/app/ask'
import {useChat, useChatData, useExtensions, useStill, useWholeChat} from '@/app/context'
import {messageExtrasFacet, noticesFacet, panelsFacet, roomActionsFacet, roomBannersFacet, screensFacet, settingsFacet} from '@/app/extensionPoints'
import {panelHref, screenHref} from '@/app/route'
import {dropSecondTap, useSettled} from '@/app/settled'
import {useOpened} from '@/app/Sheet'
import type {ExtensionCode, OwnExtension, RoomExtension} from '@/chat/api'
import {checkSize, inMB, LARGE, Larger} from '../../../shared/codeFile'
import {isSameCode, isSameName, readClaims} from '../../../shared/extension'
import {pointing} from '../changeThis/pointing'
import {useAttempt} from '../useAttempt'
import {plainly} from '../whom'
import {Changes, ChangesOrAll} from './Changes'
import {inTime, SOON_MS} from './inTime'
import {AllThatCame, AsksNow, Taking} from './Taking'
import {useAgreed, useCodes, useElsewhere, useMayChange, useNamesIn, useTwice} from './useCodes'
import {useIsUnverified} from './useIsUnverified'
import {CalledOff, Progress, useTransfer} from './transfer'
import {useUnsentCode} from './unsent'
import {fromOf, isNextOf} from './versions'
import {useOrder} from './useOrder'
import {Pictures} from './Pictures'
import {useRoomPictures} from './usePictures'
import {CodeId} from './ShowCodeId'
import {Versions} from './VersionList'
import {WhoHas} from './WhoHas'
import {ForEveryone} from './ForEveryone'
import {AddHere} from './AddHere'
import {JustForYou} from './JustForYou'
import {Answering, SentBy} from './Answering'
import {InMessage} from './InMessage'
import {LookPage} from './Look'
import {OfferButton, useOffer, WhatHappens} from './Offer'
import {fillIn, OnlyHere, OwnExtensions, OwnNotice, OwnSetting, Untold} from './Own'
import {Review, type Proposal} from './Review'
import {aboutTheirs, Claim, Code, CodeField, Danger, DangerAsBefore, FromAnother, Heading, isInUse, Named, NO_NAME, NotKept, Notes, OFF, offLabelOf, LOOK, lookHref, PANEL, SafeStart, SCREEN, stateOfTheirs, statusOf, StillRuns, StillWaiting, Theirs, timesInWords, TOLD, UPDATES_YOURS} from './Shown'
import './extensions.css'

const useCarried = (roomId: string) => useChatData(chat => chat.roomExtensions.list(roomId), [roomId])

/** What the person is looking at. It stays that, whatever happens to the room meanwhile, until they ask for the newer one. */
interface Shown {
  extension: RoomExtension
  code: ExtensionCode
  approved: string | null
  /** The server doesn't have its file any more, so `code.source` is what they have here. */
  isLost: boolean
  swapped: boolean
  /** What they have on while the room has this version. `isNext` if this one surely comes right after it, from the same person. */
  before: {source: string; isLast: boolean; isNext: boolean} | null
}

/** The version that they have on another device, while the chat has one more. It runs here once they've looked at it. Their word on the chat's one stays as it is. */
const WaitingHere = ({roomId, theirs}: {roomId: string; theirs: OwnExtension}) => {
  const extensions = useExtensions()
  const [source, setSource] = useState<string | null>(null)
  const {busy, error, failure, attempt} = useAttempt()
  const transfer = useTransfer()
  const load = (most: number) => attempt(async () => setSource(await transfer.follow(following => extensions.own.codeAsked(theirs, {...following, most}))))
  // Only the first time. Another one gets a component of its own.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(LARGE), [])
  const large = failure?.thrown instanceof Larger ? failure.thrown.size : null
  const elsewhere = useElsewhere(readClaims(source ?? '').name, source ?? '', theirs.id)
  return (
    <div className="asked" role="group" aria-label="The version you have">
      <p><b>You have another version than this chat.</b> It doesn’t run on this device until you’ve looked at it.</p>
      <Progress transfer={transfer} />
      {error && <p className={large === null ? 'error' : 'quiet'} role="alert">{error} <button className="chip" disabled={busy} onClick={() => void load(large ?? LARGE)}>{large === null ? 'Try again' : 'Download'}</button></p>}
      {source !== null && <>
        <Code source={source} title="Code of the version you have" isFolded />
        <Danger />
        {elsewhere === 'updated' && <p>{UPDATES_YOURS}</p>}
        <button className="chip" disabled={busy} onClick={event => {
          dropSecondTap(event) // what's below comes up
          void attempt(() => extensions.turnOn(roomId, {...theirs.carried!, addedBy: ''}, source, {isWaitingOne: true}))
        }}>Use this version</button>
      </>}
    </div>
  )
}

const Carried = ({roomId, extension, mayChange, onReplace}: {roomId: string; extension: RoomExtension; mayChange: boolean; onReplace: (source: string, isToEdit?: boolean) => void}) => {
  const chat = useChat()
  const wholeChat = useWholeChat()
  const encrypted = useStill(useChatData(c => c.room(roomId)?.encrypted, [roomId]))
  const extensions = useExtensions()
  const [loaded, setShown] = useState<Shown | null>(null)
  const shown = useStill(loaded)
  const [failure, setProblem] = useState<Error | null>(null)
  const problem = useStill(failure)
  const {busy, error, attempt} = useAttempt()
  const ask = useAsk()
  const transfer = useTransfer()
  /** What they have on instead, for comparing it with code of the room. */
  const readBefore = async (): Promise<(code: ExtensionCode) => Shown['before']> => {
    const had = await inTime(extensions.own.ofRooms.agreedBefore(roomId, extension), SOON_MS).catch(() => null)
    const old = had && await inTime(chat.roomExtensions.look(roomId, {...extension, eventId: had.eventId}), SOON_MS).catch(() => null)
    return code => had && {...had, isNext: had.isLast && !!old && isNextOf(had.hash, old, code)}
  }
  /** `most` is what they've been told, because by now there can be another version. */
  const load = async (most: number) => {
    setProblem(null)
    try {
      const [beforeOf, own, {code, isLost}] = await Promise.all([
        readBefore(), extensions.approved(roomId, extension), transfer.follow(following => extensions.own.ofRooms.load(chat, roomId, extension, {...following, most})),
      ])
      setShown({extension, code, isLost, before: beforeOf(code), approved: own, swapped: await extensions.isSwapped(roomId, extension, code.source, code.version)})
    } catch (e) {
      setProblem(e as Error)
    }
  }
  // Only the first time.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(LARGE), [])
  const hasNewer = shown !== null && shown.extension.eventId !== extension.eventId
  const {state, hasRun, hasRunOther, isUnseen, usesNewer} = useStill({
    state: extensions.state(roomId, hasNewer ? shown.extension : extension), hasRun: extensions.hasRun(roomId, extension), hasRunOther: extensions.own.ofRooms.hasRunOther(roomId, extension),
    isUnseen: extensions.own.ofRooms.taking.news().some(news => news.roomId === roomId && news.id === extension.id && news.isUntold),
    usesNewer: hasNewer && ['on', 'own'].includes(extensions.state(roomId, extension).kind),
  })
  const isOn = !hasNewer && !OFF.includes(state.kind)
  /** The one that they have instead of this version, if any. */
  const theirs = !hasNewer && 'theirs' in state ? state.theirs : null
  /** In whichever version, also one that came while they were reading another. */
  const isUsed = isInUse(state)
  const isTheirsOn = theirs !== null && isUsed
  /** Otherwise it's what the server has. */
  const isCopy = isOn && !!shown && shown.approved !== null
  const {isUnverified, isLooking} = useIsUnverified(shown?.code.writer)
  /** Until it's known who that is: it decides how much there is to read, and that mustn't change while somebody reads. */
  const source = !shown || (shown.before?.isNext && isLooking) ? null : isCopy ? shown.approved : shown.code.source
  const {name, description} = readClaims(source ?? '')
  const id = extensions.own.ofRooms.idOf(roomId, extension)
  /** Not with what they approved, if the server gives other code for that now. */
  const pictures = useRoomPictures(roomId, extension, shown && source === shown.code.source ? shown.code : undefined)
  /** It's compared only while they decide about it. */
  const before = isTheirsOn ? shown?.before ?? null : null
  /** Their own of this name that works here, while the chat's isn't on for them. */
  const mine = !isUsed && !hasNewer ? extensions.own.placesOf(name).find(({carried, isOn: isOnThere, rooms}) => !carried && isOnThere && (rooms?.includes(roomId) ?? true)) : undefined
  const elsewhere = useElsewhere(name, source ?? '', id)
  const mineCode = useCodes(mine ? [mine.hash] : [])?.get(mine?.hash ?? '')
  const hasMine = !!mine && isSameCode(mineCode ?? '', source ?? '')
  const isMineOther = !!mine && typeof mineCode === 'string' && !hasMine
  /** What a yes updates besides, if that's somebody else's. */
  const others = isOn || hasNewer ? [] : extensions.own.placesOf(name).filter(each => each.id !== id && (!each.carried || each.isOn)).map(each => extensions.own.whole().find(one => one.id === each.id)!)
  const another = elsewhere === 'updated' && shown && !shown.code.writer.mine ? others.find(({from}) => from?.id !== shown.code.writer.id) : undefined
  /** What they have elsewhere, to compare this with where they have nothing here. */
  const have = useAgreed(before ? undefined : others.find(({hash}) => hash !== shown?.code.hash)?.id)
  const stateOfMine = mine && extensions.own.state(mine.id)
  const isOneStep = !!before?.isNext && !isUnverified && encrypted === true
  const isUpdate = isTheirsOn || isMineOther
  /** Another chat has it. What this page does is for this chat and for the person, so another version goes by way of the page for updating all places. */
  const isInOther = extensions.own.placesOf(name).some(({carried}) => carried && carried.roomId !== roomId)
  const isForAll = isUpdate && isInOther && elsewhere === 'updated'
  const isMaybeOlder = isUpdate && shown !== null && !before?.isNext
  const isTaking = extensions.own.ofRooms.taking.people(roomId, extension) !== null
  /** It came without asking while this page was open. */
  const isCopyNew = isOn && state.kind !== 'starting' && !!shown && shown.approved === null
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (isCopyNew) void load(LARGE) }, [isCopyNew])
  const waiting = theirs?.kind === 'waiting' ? extensions.own.whole().find(each => each.id === id) : undefined
  /** The code of theirs got here only after the page was opened. */
  const isBeforeNew = isTheirsOn && !!shown && !before && extensions.own.agreedHash(id) !== null
  useEffect(() => {
    if (isBeforeNew) void readBefore().then(beforeOf => setShown(now => now && {...now, before: beforeOf(now.code)}))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isBeforeNew])
  const turnOn = () => attempt(async () => {
    const {writer, writtenBy: name} = shown!.code
    // One's own message says nothing about whose code it is: it can be pasted.
    await extensions.turnOn(roomId, extension, source!, {from: writer.mine ? null : fromOf({id: writer.id, name}, {...shown!.code, isUnverified}), version: source === shown!.code.source ? shown!.code.version : undefined, isNext: before?.isNext, ...(pictures.length && {pictures})})
    setShown(now => now && {...now, approved: source, swapped: false})
  })
  const keep = () => attempt(async () => extensions.own.ofRooms.keep(roomId, extension))
  const turnOff = () => attempt(async () => {
    extensions.turnOff(roomId, extension)
    // The copy is gone, so this is what turning it on again would be about.
    if (shown) setShown({...shown, approved: null, swapped: await extensions.isSwapped(roomId, extension, shown.code.source, shown.code.version)})
  })
  const pressOff = (event: MouseEvent) => {
    dropSecondTap(event) // what's below comes up
    void turnOff()
  }
  const remove = async () => {
    const question = {title: `Remove ${name ? `“${plainly(name)}”` : 'this extension'} for everyone in this chat?`, about: ['It stops for everyone who uses it from here. People who also have it for themselves keep theirs.'], yes: 'Remove', isForGood: true}
    if (await ask(question)) await attempt(() => chat.roomExtensions.remove(roomId, extension.id))
  }
  const takeTo = (how: {onlyIn: string} | {isToEdit: true}) => {
    const {writtenBy, writer, encrypted, trustIssue} = shown!.code
    void fillIn(wholeChat, extensions.own.list(), {source: source!, pictures, from: {name: writtenBy, ...writer, encrypted, trustIssue, original: source!, isOnlyHere: shown!.isLost}, here: roomId, ...how})
  }
  const settled = useSettled<HTMLDivElement>() // “Turn off” comes where “Keep mine” was
  const mayKeep = state.kind === 'changed' && isTheirsOn
  const no = mayKeep ? 'Keep mine' : offLabelOf(state)
  const yes = !isUpdate ? 'Turn on' : isMaybeOlder ? 'Use this version' : 'Update'
  return (
    <section>
      <h3>{name ? `“${name}”` : source === null ? 'An extension' : 'An extension without a name'}</h3>
      {description && <Claim title="What the author says">{description}</Claim>}
      {source !== null && <Pictures pictures={pictures} />}
      {!hasNewer && <p role="status">{hasMine ? 'You have this version.' : statusOf(isMineOther ? {kind: 'changed', theirs: stateOfMine!} : state, {isShown: true, isNext: before?.isNext})}</p>}
      {hasMine && state.kind === 'off' && <p>{['on', 'starting'].includes(stateOfMine!.kind) ? `It’s still on here, because you have it ${mine.rooms ? 'as your own' : 'in every chat'}.` : aboutTheirs(stateOfMine!)} <a className="chip" href={screenHref(SCREEN)}>Your extensions</a></p>}
      {isTaking && !isOn && !hasNewer && source !== null && <p>You chose to update without asking, but achat couldn’t confirm this version. So it asks.</p>}
      {isMaybeOlder && <p><b>achat can’t tell whether this is newer than yours.</b> It may be older, or you may have missed versions in between.</p>}
      <WhoHas roomId={roomId} extension={extension} />
      {theirs?.kind !== 'on' && <Notes state={stateOfTheirs(state)} />}
      {(isUsed ? hasRunOther : hasRun) && <StillRuns isNewer={isUsed} />}
      {waiting && <WaitingHere key={waiting.carried!.eventId} roomId={roomId} theirs={waiting} />}
      {shown && <p className="quiet">
        {shown.code.addedBy ? `Sent by ${shown.code.writtenBy}. According to the server, ${shown.code.addedBy} shared it here.` : `Shared by ${shown.code.writtenBy}.`}
        {!shown.code.mayStillChange && ' Not everyone named here may still change extensions in this chat.'}
        {encrypted === false && ' This chat isn’t encrypted, so its server could have changed who this is from, and the code.'}
      </p>}
      {shown?.code.trustIssue && <p className={shown.code.trustIssue.level === 'warning' ? 'error' : 'quiet'}>{shown.code.trustIssue.text}. Someone else could have written this, including the code.</p>}
      {shown?.swapped && <p className="error">{isCopy ? 'The server now gives other code for this, or calls it another version. You’re still running what you turned on, and that’s what you see here.'
        : 'This isn’t what you turned on before, and nobody has shared a new version. The server may have changed it.'}</p>}
      {shown?.isLost && isCopy && !hasNewer && <p><b>The server lost this code.</b> Yours still works, but nobody else can turn it on. {mayChange ? <button className="chip" onClick={() => onReplace(source!)}>Share it again</button> : 'Someone who has it on and may change extensions here can share it again.'}</p>}
      {isOn && state.kind !== 'own' && isCopy && name && <Answering key={source} id={id} name={name} only={roomId} isOfRoom />}
      {/* Only for stopping it: the page is about other code. */}
      {isTheirsOn && theirs.kind !== 'own' && extensions.own.answers.rooms(id).length > 0 && <Answering id={id} name="" only={roomId} isOfRoom />}
      {name && !hasNewer && <AsksNow roomId={roomId} id={extension.id} name={name} />}
      {!hasNewer && <Taking key={extension.eventId} roomId={roomId} extension={extension} offered={isOn && !extensions.own.ofRooms.taking.isElsewhere(roomId, extension, name ?? '') && !extensions.own.asking() && isCopy && name && encrypted && source === shown.code.source ? {name, source, version: shown.code.version} : null} />}
      {problem && <p className={problem instanceof Larger ? 'quiet' : 'error'} role="alert">{problem.message} <button className="chip" onClick={() => void load(problem instanceof Larger ? problem.size : LARGE)}>{problem instanceof Larger ? 'Download' : 'Try again'}</button></p>}
      {source === null ? !problem && <><p className="quiet" role="status">Loading…</p><Progress transfer={transfer} /></> : before && isOneStep ? <ChangesOrAll before={before.source} now={source} /> : <>{before && <Changes before={before.source} now={source} since={before.isLast ? undefined : 'the version you last looked at'} />}{!before && typeof have === 'string' && !isSameCode(have, source) && <Changes before={have} now={source} />}<Code source={source} isFolded /></>}
      {source !== null && <CodeId source={source} here={{roomId, extension}} />}
      {hasNewer ? (
        <div className="newer" role="status">
          <p>The chat got another version while you were reading. What you see is the one before.{usesNewer ? ` You’re using the new one.${isUnseen ? ' It came without asking.' : ''}` : isUsed && ` ${aboutTheirs(stateOfTheirs(state), 'theirs' in state ? undefined : 'it')}`}</p>
          <button className="secondary" onClick={() => { setShown(null); void load(LARGE) }}>Show the new one</button>
        </div>
      ) : <>
        {source !== null && !isOn && <>{isOneStep ? <DangerAsBefore /> : <Danger />}<p>Only this exact code will run.{!(isTaking && before?.isNext) && ' A new version asks you first.'}</p>{!isUsed && <p>{TOLD}</p>}</>}
        {another && <FromAnother than={another.from} />}
        {!isOn && elsewhere === 'updated' && <p>{UPDATES_YOURS}{isForAll && ' On the next page, you choose which other chats get it, too.'}</p>}
        {mayKeep && isUnseen && <p><b>Yours came without asking, and you haven’t looked at it yet.</b></p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="answers" {...settled}>{/* With a key for each, or a held one would go on with what comes next. */}
          {state.kind !== 'off' ? <button key={no} className="secondary" disabled={busy} onClick={event => (mayKeep ? void keep() : pressOff(event))}>{no}</button> : <span />}
          {!isOn && source !== null && (isForAll ? <a key="next" className="primary" href={lookHref(roomId, extension.eventId)}>{yes}…</a> : <button key={yes} className="primary" disabled={busy} onClick={() => void turnOn()}>{yes}</button>)}
        </div>
        {mayKeep && <div className="choices"><button className="chip" disabled={busy} onClick={pressOff}>Turn off</button></div>}
      </>}
      {/* Not what the server has changed since: nobody could tell who that's from. */}
      {name && shown && !hasNewer && !shown.swapped && <div className="choices">
        <button className="chip" onClick={() => pointing.set({roomId, id: extension.id, name, source: source!})}>Ask Claude to change it</button>
        {!extensions.own.placesOf(name).some(({carried, rooms, isOn: isOnThere}) => !carried && !rooms && isOnThere) && <button className="chip" onClick={() => takeTo({onlyIn: roomId})}>Use it everywhere</button>}
      </div>}
      {mayChange && <div className="choices">
        <button className="chip" disabled={source === null && !problem} onClick={() => (isOn && shown && isInOther ? takeTo({isToEdit: true}) : onReplace(source ?? '', true))}>Edit the code</button>
        <button className="chip" disabled={busy} onClick={() => void remove()}>Remove for everyone here</button>
      </div>}
      <Versions roomId={roomId} extension={extension} />
      {isUsed && <OnlyHere />}
    </section>
  )
}

/** In the place of one that's getting another version, until it's known which. Theirs goes on meanwhile, so the way to turn it off stays. */
const BetweenVersions = ({roomId, theirs}: {roomId: string; theirs: RoomExtension}) => {
  const extensions = useExtensions()
  const {busy, error, attempt} = useAttempt()
  const decision = extensions.own.whole().find(({id}) => id === extensions.own.ofRooms.idOf(roomId, theirs))
  const name = decision ? extensions.own.nameOf(decision) : ''
  const state = useStill(stateOfTheirs(extensions.state(roomId, theirs)))
  if (!isInUse(state)) return null
  return (
    <section>
      {name ? <Named name={name} /> : <h3>An extension</h3>}
      <p role="status">This chat is getting another version. {aboutTheirs(state)}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="choices"><button className="chip" disabled={busy} onClick={() => void attempt(async () => extensions.turnOff(roomId, theirs))}>Turn off</button></div>
    </section>
  )
}

/** Code that wasn't added yet. `replacing` is the id of the extension that it's a new version of. Without that, they can choose somebody else to have it than this chat. */
interface Unsent extends Pick<Proposal, 'forWhom'>, Partial<Pick<Proposal, 'rooms'>> {
  source: string
  replacing: string | null
  /** The message with the version that it takes the place of, as the person last saw it. */
  onto?: string
  /** It's what the chat has, until they change it. Sending that again would only ask everybody. */
  isUntouched?: true
}
const isWritten = ({source, replacing}: Partial<Unsent>) => typeof source === 'string' && source.trim() !== '' && (replacing === null || typeof replacing === 'string')

const Add = ({roomId, unsent, unsent: {source, replacing, onto}, isKept, onChange, onDone}: {roomId: string; unsent: Unsent; isKept: boolean; onChange: (unsent: Unsent) => void; onDone: () => void}) => {
  const chat = useChat()
  const extensions = useExtensions()
  const {busy, error, attempt} = useAttempt()
  /** `new` if they had none with this name when they began to look. Otherwise it's about this chat, which the page for updating theirs may not reach. */
  const [looking, setLooking] = useState<false | 'new' | 'here'>(false)
  const staysOff = replacing !== null && extensions.own.ofRooms.isRefused(roomId, {id: replacing})
  const have = useAgreed(replacing === null || staysOff ? undefined : extensions.own.ofRooms.idOf(roomId, {id: replacing}))
  const look = () => attempt(async () => {
    const {name} = readClaims(source)
    if (!name) throw new Error(NO_NAME)
    checkSize(source)
    setLooking(replacing === null && (unsent.forWhom === 'one' || !extensions.own.placesOf(name).some(({carried, isOn}) => !carried || isOn)) ? 'new' : 'here')
  })
  /** One that somebody else put there meanwhile, which the person has to see before theirs takes its place. */
  const transfer = useTransfer()
  const [theirs, setTheirs] = useState<ExtensionCode | Error | null>(null)
  /** For a new one: what the chat has with this name gets a new version, so that it doesn't have it twice. */
  const name = looking === 'here' ? readClaims(source).name : null
  const offered = replacing === null && name !== null ? {name, source} : null
  const offering = useOffer(roomId, offered, 0, true)
  const isElsewhereOther = useElsewhere(name, source, replacing === null ? undefined : extensions.own.ofRooms.idOf(roomId, {id: replacing})) === 'updated'
  /** Another one there can be called like this by now. Undefined until that's known. */
  const names = useNamesIn(roomId, useCarried(roomId).filter(({id}) => looking && replacing !== null && id !== replacing))
  const isTwin = names?.some(each => isSameName(each, name)) ?? false
  const add = () => attempt(async () => {
    const now = await chat.roomExtensions.current(roomId)
    const there = now.find(({id}) => id === replacing)
    if (!there) {
      onChange({source, replacing: null})
      throw new Error('Someone removed this extension from the chat since you started. You can still share yours.')
    }
    if (there.eventId !== onto) {
      setTheirs(await transfer.follow(following => chat.roomExtensions.load(roomId, there, {...following, most: LARGE})).catch((why: Error) => {
        if (why instanceof CalledOff) throw why // they haven't seen it
        return why
      }))
      return onChange({...unsent, onto: there.eventId})
    }
    const added = await transfer.follow(following => chat.roomExtensions.put(roomId, {name: readClaims(source).name!, source}, there.id, now, following))
    try {
      if (staysOff) extensions.turnOff(roomId, added) // or it would ask about what they have off
      else await extensions.turnOn(roomId, added, source, {version: added.version, isNext: true})
    } catch (failure) {
      console.warn('What was decided about an extension couldn’t be kept', failure) // it's there, so it asks
    }
    onDone()
  })
  return (
    <div className="extensions" {...useSettled<HTMLDivElement>()}>
      {!isKept && <NotKept />}
      {looking === 'new' ? <Review name={readClaims(source).name!} proposal={{rooms: [roomId], forWhom: 'all', ...unsent, here: roomId}} alsoIn={unsent.forWhom === 'one' ? unsent.rooms ?? [roomId] : []} isSent={false} onEdit={() => {}} back={() => setLooking(false)} onLeave={onDone}
        onChange={({forWhom, rooms}) => onChange({...unsent, forWhom, rooms})} onDone={onDone} onShared={onDone} /> : looking ? (
        <section key={`look ${onto}`}>{/* Another one once there's something else to read, so that the second half of a double tap sends nothing. */}
          {offered ? <Heading isNext>Share “<Theirs text={offered.name} />” with “{plainly(offering.room?.name ?? '')}”?</Heading> : <Named name={readClaims(source).name ?? ''} isNext />}
          {theirs instanceof Error ? <p><b>Someone shared another version here since you started, {theirs instanceof Larger ? `which is ${inMB(theirs.size)}, so achat hasn’t downloaded it` : 'and achat couldn’t read it'}.</b> Yours hasn’t been sent yet. If you go on, yours replaces theirs.</p> : theirs ? <>
            <p><b>Since you started, this chat got another version, shared by <Theirs text={theirs.writtenBy} />.</b> Yours hasn’t been sent yet. If you go on, yours replaces theirs.</p>
            <Changes before={theirs.source} now={source} since="that version" otherwise={<Code source={theirs.source} title="All of that version" />} />
          </> : typeof have === 'string' && <Changes before={have} now={source} />}
          <Code source={source} isFolded />
          <Danger />
          {offered ? <WhatHappens offering={offering} offered={offered} writer={null} />
            : <p>This sends the code to the chat as a message. Everyone there can look at it and decide. {staysOff ? 'For you it stays off.' : 'For you it’s on right away.'}{!staysOff && `${isElsewhereOther ? ` ${UPDATES_YOURS}` : ''} ${TOLD}`}</p>}
          {isTwin && <p><b>This chat has another one called “<Theirs text={name!} />”.</b> If you go on, it has two with that name.</p>}
          {(error || offering.error) && <p className="error" role="alert">{error || offering.error}</p>}
          <Progress transfer={offered ? offering.transfer : transfer} />
          <div className="answers">
            <button className="secondary" disabled={busy || offering.isSending} onClick={() => setLooking(false)}>Back</button>
            {offered ? <OfferButton offering={offering} onSent={onDone} /> : <button className="primary" disabled={busy || !names} onClick={event => {
              dropSecondTap(event) // or it would call off what it has just begun
              void add()
            }}>{busy ? 'One moment…' : 'Update'}</button>}
          </div>
        </section>
      ) : (
        <section key="write">
          <h3>{replacing ? 'Edit the code' : 'Add an extension'}</h3>
          <CodeField source={source} onChange={changed => onChange({...unsent, source: changed, isUntouched: undefined})} />
          {error && <p className="error" role="alert">{error}</p>}
          <div className="answers">
            <button className="secondary" onClick={onDone}>Cancel</button>
            <button className="primary" disabled={!source.trim() || unsent.isUntouched} onClick={() => void look()}>Next</button>
          </div>
        </section>
      )}
    </div>
  )
}

const RoomExtensions = ({roomId}: {roomId: string}) => {
  const extensions = useExtensions()
  const {safe} = extensions
  const {carried, between} = useStill({carried: useCarried(roomId), between: extensions.own.ofRooms.betweenVersions(roomId)})
  const inOrder = useOrder([...carried, ...between])
  const twice = useStill(useTwice(roomId, carried))
  const hasNone = useStill(useChatData(chat => !chat.roomExtensions.replaced(roomId).length, [roomId])) && !carried.length
  const may = useStill(useMayChange(roomId))
  const mayChange = may ?? false
  const adding = useOpened<true>()
  const waiting = useUnsentCode<Unsent>(roomId, isWritten)
  const {value: unsent, set: setUnsent, isKept} = waiting
  const settled = useSettled<HTMLDivElement>() // what goes brings the next one under the finger
  const settledAfter = useSettled<HTMLDivElement>()
  if (unsent) return <Add roomId={roomId} unsent={unsent} isKept={isKept} onChange={setUnsent} onDone={() => setUnsent(null)} />
  return (
    <div className="extensions" {...settled}>
      <p>An extension is a small program that changes how achat looks and works. Those of a chat work only there, and only for people who turn them on.{!extensions.own.asking() && ' Your choice counts on all your devices.'}{hasNone && ' This chat has none yet.'}</p>
      <AllThatCame roomId={roomId} />
      {twice.map(({name, by}) => <p key={name}>This chat has “<Theirs text={name} />” {timesInWords(by.length)}, shared {by.map((who, i) => <Fragment key={i}>{i > 0 && (i < by.length - 1 ? ', ' : ' and ')}by {who === null ? 'you' : <Theirs text={who} />}</Fragment>)}.</p>)}
      {inOrder.map(extension => between.includes(extension) ? <BetweenVersions key={`between ${extension.id}`} roomId={roomId} theirs={extension} /> :
        <Carried key={extension.id} roomId={roomId} extension={extension} mayChange={mayChange && unsent !== undefined} onReplace={(source, isToEdit) => setUnsent({source, replacing: extension.id, onto: extension.eventId, ...(isToEdit && source && {isUntouched: true})})} />)}
      <JustForYou roomId={roomId} carried={carried} />
      {unsent === undefined ? <StillWaiting {...waiting} /> : may !== undefined && <button className="secondary" onClick={() => adding.open(true)}>Add an extension</button>}
      {adding.what && <AddHere key={`add ${adding.nth}`} roomId={roomId} carried={carried} mayShare={mayChange} onPaste={() => setUnsent({source: '', replacing: null, ...(!mayChange && {forWhom: 'one', rooms: [roomId]})})} onClose={adding.close} />}
      <div className="after" {...settledAfter}>{/* In here, what comes and goes by itself keeps nothing above from being tapped. */}
        <p className="quiet"><SafeStart safe={safe} /></p>
        <Untold />
        <ForEveryone roomId={roomId} />
      </div>
    </div>
  )
}

/** Says nothing that comes from the extension, which could pretend to be a word from achat. */
const Undecided = ({roomId}: {roomId: string}) => {
  const extensions = useExtensions()
  const carried = useCarried(roomId)
  const states = carried.map(extension => extensions.state(roomId, extension))
  const kinds = states.map(({kind}) => kind)
  if (extensions.safe) return null
  const [says, asks] = kinds.includes('changed') ? ['There’s a new version of an extension in this chat', 'Take a look']
    : kinds.includes('new') ? ['There’s an extension in this chat', 'Take a look']
    : states.some(state => stateOfTheirs(state).kind === 'waiting') ? ['An extension in this chat is waiting for you', 'Take a look']
      : extensions.own.ofRooms.taking.news().some(news => news.roomId === roomId) ? ['An extension in this chat updated without asking, as you allowed', 'See what changed'] : []
  return says && <a className="undecided-extension" href={panelHref(roomId, PANEL)}>{says}<b>{asks}</b></a>
}

/** The way to where they're switched off. An extension can change every other one, such as the page about the room. */
const Active = ({roomId}: {roomId: string}) => {
  const extensions = useExtensions()
  const there = [...useCarried(roomId), ...extensions.own.ofRooms.betweenVersions(roomId)]
  if (!there.some(extension => isInUse(extensions.state(roomId, extension)))) return null
  return (
    <a className="icon-button active-extensions" href={panelHref(roomId, PANEL)} aria-label="Extensions in this chat" title="Extensions in this chat">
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
  screensFacet.of({fixed: true, id: LOOK, title: 'Add an extension', wide: true, Component: LookPage}),
  noticesFacet.of({fixed: true, id: 'extensions-elsewhere', Component: OwnNotice}),
  panelsFacet.of({fixed: true, id: PANEL, title: 'Extensions', fromAbout: true, beside: true, Component: RoomExtensions}),
  roomBannersFacet.of({fixed: true, id: 'undecided-extension', Component: Undecided}),
]
