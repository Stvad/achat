import {useEffect, useState, useSyncExternalStore, type ReactNode} from 'react'
import {useChatData, useExtensions, useStill} from '@/app/context'
import {dropSecondTap, useSettled} from '@/app/settled'
import {Sheet} from '@/app/Sheet'
import type {OwnExtension, RoomExtension} from '@/chat/api'
import {LARGE, Larger} from '../../../shared/codeFile'
import {isSameName, readClaims} from '../../../shared/extension'
import {pointing} from '../changeThis/pointing'
import {workshop} from '../changeThis/workshop'
import {useRoomNames} from '../roomNames'
import {useAttempt} from '../useAttempt'
import {plainly} from '../whom'
import {Changes} from './Changes'
import {showFromTop} from './InSteps'
import {Ready} from './Offer'
import {inGroups, inWords, WhichVersion} from './Own'
import {Pictures} from './Pictures'
import {Code, Danger, Heading, OFF, stateOfTheirs, Theirs, Whose, WORDS} from './Shown'
import {Progress, useTransfer} from './transfer'
import {useAgreed, useCodes, useElsewhere, useKnownRooms, useNamesIn} from './useCodes'
import {useOwnPictures} from './usePictures'
import './AddHere.css'

const NO_ROLE = 'Only people whose role allows it can share extensions here.'

/** One that they have, and this chat doesn't. `one` is the version that it's about. */
interface Mine {
  key: string
  name: string
  one: OwnExtension
  /** Whether they've looked at its code. It can have come without asking. */
  isLookedAt: boolean
  /** It works here already, as their own. */
  isHere: boolean
  /** Where it is, or why it isn't on. */
  says: string
}
/** All that they have by name, without what this chat has. Undefined until that's known. */
const useMine = (roomId: string, carried: readonly RoomExtension[]): readonly Mine[] | undefined => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const inRooms = own.ofRooms.on().filter(each => each.roomId !== roomId)
  useKnownRooms(inRooms)
  const names = useNamesIn(roomId, carried)
  const isInChat = (name: string) => names!.some(its => isSameName(its, name)) || own.placesOf(name).some(({carried: its}) => its?.roomId === roomId && own.ofRooms.has(roomId, its))
  const found = names && inGroups(own.list(), inRooms, own).filter(({name}) => name && !isInChat(name)).map(({key, name, own: mine, rooms}): Mine => {
    const places = [
      ...mine.map(extension => ({extension, kind: own.state(extension.id).kind, rooms: extension.rooms})),
      ...rooms.map(({id, carried: its}) => ({extension: own.whole().find(each => each.id === id)!, kind: stateOfTheirs(own.ofRooms.state(its.roomId, own.ofRooms.now(its))).kind, rooms: [its.roomId]})),
    ]
    const on = places.filter(({kind}) => !OFF.includes(kind))
    const [known] = own.versionsOf(name)
    return {
      key, name, one: known ?? places[0].extension, isLookedAt: !!known,
      isHere: on.some(each => each.rooms?.includes(roomId) ?? true),
      says: on.length ? `On in ${inWords([...new Set(on.flatMap(each => each.rooms ?? []))].map(nameOf))}.` : WORDS[places[0].kind],
    }
  })
  return useStill(found)
}

const Row = ({mine: {name, one, isHere, says}, mayShare, onPick}: {mine: Mine; mayShare: boolean; onPick: () => void}) => {
  const code = useCodes([one.hash])?.get(one.hash)
  const {description} = readClaims(code ?? '')
  const pictures = useOwnPictures(one)
  return (
    <li>
      <button disabled={isHere && !mayShare} onClick={onPick}>
        <Theirs text={name} />
        {description && <small className="description"><Theirs text={description} /></small>}
        <small>{isHere ? `On for you already. ${mayShare ? 'Share it with everyone here?' : NO_ROLE}` : <Theirs text={says} />}</small>
      </button>
      <Pictures pictures={pictures.slice(0, 1)} isSmall />
    </li>
  )
}

/** The code of one that they have. It may not be on this device, and a large one is fetched only on a press. */
const useSource = (one: OwnExtension) => {
  const {own} = useExtensions()
  const [found, setFound] = useState<{hash: string; source: string} | null>(null)
  const transfer = useTransfer()
  const {busy, error, failure, attempt} = useAttempt()
  const load = (most = LARGE) => attempt(async () => {
    const source = await own.code(one.hash) ?? await transfer.follow(following => own.codeAsked(one, {...following, most}))
    setFound({hash: one.hash, source})
  })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [one.hash])
  const size = failure?.thrown instanceof Larger ? failure.thrown.size : undefined
  return {
    source: found?.hash === one.hash ? found.source : null,
    loading: error ? <p className={size === undefined ? 'error' : 'quiet'} role="alert">{error} <button className="chip" onClick={() => void load(size)}>{size === undefined ? 'Try again' : 'Download'}</button></p>
      : busy && <><p className="quiet" role="status">Loading its code…</p><Progress transfer={transfer} /></>,
  }
}

/** All that there is to read before a yes to code that they haven't looked at. */
const ToRead = ({one, source}: {one: OwnExtension; source: string}) => {
  const before = useAgreed(one.id)
  return (
    <>
      <p><b>You haven’t looked at this version yet.</b></p>
      <Whose from={one.from} isAdded />
      {before === undefined ? <p className="quiet" role="status">One moment…</p> : before === null ? <Code source={source} />
        : <Changes before={before} now={source} since="the version you last looked at" otherwise={<Code source={source} />} />}
      <Danger />
    </>
  )
}

type Step = 'who' | 'me' | 'all'
/** About one of theirs. Nothing happens before its code is here, or they would say yes to something that nobody can show them. */
const Picked = ({roomId, room, mine: {name, one, isLookedAt, isHere}, mayShare, onBack, onAdded, close}: {roomId: string; room: string; mine: Mine; mayShare: boolean; onBack: () => void; onAdded: (name: string) => void; close: () => void}) => {
  const {own} = useExtensions()
  const [step, setStep] = useState<Step>(isHere ? 'all' : 'who')
  const {source, loading} = useSource(one)
  const pictures = useOwnPictures(one)
  const {busy, error, attempt} = useAttempt()
  const isUpdate = useElsewhere(name, source ?? '', one.id) === 'updated' && source !== null
  const [what, where] = [`“${plainly(name)}”`, `“${room}”`]
  const addForMe = () => attempt(async () => {
    await own.addIn(roomId, one, source!)
    onAdded(name)
    close()
  })
  const failed = error && <p className="error" role="alert">{error}</p>
  const inStep = (key: string, title: string, children: ReactNode) => <div key={key} ref={showFromTop} className="add-here"><Heading isNext>{title}</Heading>{children}</div>
  const settled = useSettled<HTMLDivElement>()
  return <div {...settled}>{
    own.versionsOf(name).length > 1 ? inStep('which', `Add ${what} to ${where}`, <WhichVersion name={name} />)
      : step === 'who' ? inStep('who', `Who should have ${what} in ${where}?`, <>
        <ul className="actions">
          <li><button disabled={busy || source === null} onClick={event => {
            dropSecondTap(event)
            if (isLookedAt) void addForMe()
            else setStep('me')
          }}>Just me<small>{isLookedAt && 'On right away. '}Nobody else is told.</small></button></li>
          <li><button disabled={busy || source === null || !mayShare} onClick={() => setStep('all')}>Everyone here<small>{mayShare ? 'The chat gets a message, and each person decides for themselves.' : NO_ROLE}</small></button></li>
        </ul>
        {loading}
        <p className="quiet">{isLookedAt ? 'You’ve said yes to this code before, so there’s nothing new to read.' : 'You haven’t looked at this version yet, so you’ll see its code first.'}{isUpdate && ' This updates yours, wherever you have it.'}</p>
        {failed}
        <div className="send-extension"><div className="answers"><button className="secondary" disabled={busy} onClick={onBack}>Back</button></div></div>
      </>)
        : source === null ? inStep('loading', `Share ${what} with ${where}?`, loading)
          : step === 'me' ? inStep('me', `Turn on ${what} in ${where}?`, <div className="send-extension">
            <ToRead one={one} source={source} />
            {isUpdate && <p>This updates yours, wherever you have it.</p>}
            <div className="sheet-end">
              {failed}
              <div className="answers">
                <button className="secondary" disabled={busy} onClick={() => setStep('who')}>Back</button>
                <button className="primary" disabled={busy} onClick={event => {
                  dropSecondTap(event)
                  void addForMe()
                }}>Turn on</button>
              </div>
            </div>
          </div>)
            : inStep('all', `Share ${what} with ${where}?`, <div className="send-extension">
              {!isLookedAt && <ToRead one={one} source={source} />}
              <Ready key={one.hash} roomId={roomId} isThere back="Back" about={{name, from: one.from, writer: one.from?.name ?? null, pictures, load: async () => source}} onOther={isHere ? onBack : () => setStep('who')} onSent={close} />
            </div>)
  }</div>
}

/** Adding one on a chat's page: one of theirs, which begins the list, or something new. */
export const AddHere = ({roomId, carried, mayShare, onPaste, onAdded, onClose}: {roomId: string; carried: readonly RoomExtension[]; mayShare: boolean; onPaste: () => void; /** For themselves, which the chat's page doesn't show. */ onAdded: (name: string) => void; onClose: () => void}) => {
  const room = plainly(useChatData(chat => chat.room(roomId)?.name ?? '', [roomId]))
  const canAsk = useSyncExternalStore(workshop.subscribe, workshop.where) === 'in'
  const all = useMine(roomId, carried)
  const [picked, setPicked] = useState<string | null>(null)
  const mine = all?.find(({key}) => key === picked)
  const settled = useSettled<HTMLDivElement>()
  const title = `Add an extension to “${room}”`
  return (
    <Sheet label={title} wide onClose={onClose}>{close => (
      <div {...settled}>
        {mine ? <Picked key={`picked ${mine.key}`} roomId={roomId} room={room} mine={mine} mayShare={mayShare} onBack={() => setPicked(null)} onAdded={onAdded} close={close} /> : <div key="list" ref={showFromTop} className="add-here">
          <Heading>{title}</Heading>
          {!all && <p className="quiet" role="status">Checking what this chat has…</p>}
          {all && all.length > 0 && <>
            <h4>One of yours</h4>
            <ul className="actions">{all.map(each => <Row key={each.key} mine={each} mayShare={mayShare} onPick={() => setPicked(each.key)} />)}</ul>
          </>}
          {all && <>
            <h4>Something new</h4>
            <ul className="actions">
              {canAsk && <li><button onClick={() => {
                close()
                pointing.pick(document.querySelector('.room') ?? document.body)
              }}>Ask Claude to make one</button></li>}
              <li><button disabled={!mayShare} onClick={event => {
                dropSecondTap(event)
                close()
                onPaste()
              }}>Paste code or choose a file{!mayShare && <small>{NO_ROLE}</small>}</button></li>
            </ul>
          </>}
        </div>}
      </div>
    )}</Sheet>
  )
}
