import {useEffect, useRef, useState, useSyncExternalStore, type MouseEvent} from 'react'
import {useChatData, useExtensions, useStill} from '@/app/context'
import {screenHref} from '@/app/route'
import {dropSecondTap, settle, useSettled} from '@/app/settled'
import {Sheet} from '@/app/Sheet'
import type {OwnExtension, RoomExtension} from '@/chat/api'
import {LARGE, Larger} from '../../../shared/codeFile'
import {isSameName, readClaims} from '../../../shared/extension'
import {pointing} from '../changeThis/pointing'
import {workshop} from '../changeThis/workshop'
import {useRoomNames} from '../roomNames'
import {listed} from '../listed'
import {useAttempt} from '../useAttempt'
import {plainly} from '../whom'
import {Changes} from './Changes'
import {showFromTop} from './InSteps'
import {Ready} from './Offer'
import {inGroups, saysWhere, troubleIn, WhichVersion} from './Own'
import {Pictures} from './Pictures'
import {Code, Danger, Heading, OFF, SCREEN, stateOfTheirs, Theirs, UPDATES_YOURS, Whose} from './Shown'
import {Progress, useTransfer} from './transfer'
import {useAgreed, useCodes, useElsewhere, useIsIn, useKnownRooms} from './useCodes'
import {useOwnPictures} from './usePictures'
import './AddHere.css'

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
  /** Names of chats where its new versions needn't ask. With another place they do. */
  asksAgainIn: readonly string[]
}
/** All that they have by name, without what this chat has. Undefined until that's known for the first time. */
const useMine = (roomId: string, carried: readonly RoomExtension[]): readonly Mine[] | undefined => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const inRooms = own.ofRooms.on().filter(each => each.roomId !== roomId)
  useKnownRooms(inRooms)
  const isIn = useIsIn(roomId, carried)
  const found = isIn && inGroups(own.list(), inRooms, own).filter(({name}) => name && !isIn(name)).map(({key, name, own: mine, rooms}): Mine => {
    const places = [
      ...mine.map(extension => ({extension, kind: own.state(extension.id).kind, rooms: extension.rooms, isShared: false})),
      ...rooms.map(({id, carried: its}) => ({extension: own.whole().find(each => each.id === id)!, kind: stateOfTheirs(own.ofRooms.state(its.roomId, own.ofRooms.now(its))).kind, rooms: [its.roomId], isShared: true})),
    ]
    const here = places.filter(({kind, rooms: its}) => !OFF.includes(kind) && (its?.includes(roomId) ?? true))
    const [known] = own.versionsOf(name)
    return {
      key, name, one: known ?? places[0].extension, isLookedAt: !!known, isHere: here.length > 0,
      says: here.length ? `On for you already. ${troubleIn(here)}`.trimEnd() : saysWhere(places, nameOf),
      asksAgainIn: rooms.filter(({carried: its}) => own.ofRooms.taking.people(its.roomId, its) !== null).map(({carried: its}) => nameOf(its.roomId)),
    }
  })
  /** What the chat has is read anew once it has another one, and nothing on the page goes away for that. */
  const [last, setLast] = useState(found)
  if (found && JSON.stringify(found) !== JSON.stringify(last)) setLast(found)
  return useStill(found ?? last)
}

const Row = ({mine: {name, one, isHere, says, asksAgainIn}, mayShare, busy, isAdding, error, onMe, onAll}: {
  mine: Mine
  mayShare: boolean
  busy: boolean
  isAdding: boolean
  error: string
  onMe: (event: MouseEvent) => void
  onAll: (event: MouseEvent) => void
}) => {
  const code = useCodes([one.hash])?.get(one.hash) ?? ''
  const {description} = readClaims(code)
  const pictures = useOwnPictures(one)
  const isUpdate = useElsewhere(name, code, one.id) === 'updated' && code !== ''
  const row = useRef<HTMLLIElement>(null)
  // What comes later moves the next one under a finger, and so does one that goes.
  useEffect(() => {
    const page = row.current!.closest('.add-here')!
    settle(page)
    return () => settle(page)
  }, [description, pictures.length, isUpdate])
  return (
    <li ref={row}>
      <Pictures pictures={pictures.slice(0, 1)} isSmall />
      <b><Theirs text={name} /></b>
      {description && <small className="description"><Theirs text={description} /></small>}
      <small><Theirs text={says} /></small>
      {isUpdate && <small>{UPDATES_YOURS}</small>}
      {asksAgainIn.length > 0 && <small>Once it’s here too, it asks you again before it updates in <Theirs text={listed(asksAgainIn)} />.</small>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="for-whom-here">
        {!isHere && <button className="chip" aria-label={`Just me: “${plainly(name)}”`} disabled={busy} onClick={onMe}>{isAdding ? 'One moment…' : 'Just me'}</button>}
        {mayShare && <button className="chip" aria-label={`Everyone here: “${plainly(name)}”`} disabled={busy} onClick={onAll}>Everyone here</button>}
      </div>
    </li>
  )
}

/** The code of one that they have. It may not be on this device, and a large one is fetched only on a press. */
const useSource = (one: OwnExtension) => {
  const {own} = useExtensions()
  const [source, setSource] = useState<string | null>(null)
  const transfer = useTransfer()
  const {busy, error, failure, attempt} = useAttempt()
  const load = (most = LARGE) => attempt(async () => setSource(await own.code(one.hash) ?? await transfer.follow(following => own.codeAsked(one, {...following, most}))))
  // Once: the page stays about what was picked.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [])
  const size = failure?.thrown instanceof Larger ? failure.thrown.size : undefined
  return {
    source,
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
      {before === undefined ? <p className="quiet" role="status">One moment…</p> : <>
        {before !== null && <Changes before={before} now={source} since="the version you last looked at" />}
        <Code source={source} isFolded={before !== null} />
      </>}
      <Danger />
    </>
  )
}

interface Picked {
  mine: Mine
  forWhom: 'me' | 'all'
}
/** Nothing happens before its code is here, or they would say yes to something that nobody can show them. */
const WithCode = ({roomId, mine: {name, one, isLookedAt, says}, forWhom, onBack, close}: Picked & {roomId: string; onBack: () => void; close: () => void}) => {
  const {own} = useExtensions()
  const {source, loading} = useSource(one)
  const pictures = useOwnPictures(one)
  const {busy, error, attempt} = useAttempt()
  const isUpdate = useElsewhere(name, source ?? '', one.id) === 'updated'
  const add = (event: MouseEvent) => {
    dropSecondTap(event)
    void attempt(async () => {
      await own.addIn(roomId, one, source!)
      close()
    })
  }
  const settled = useSettled<HTMLDivElement>()
  return <div className="send-extension" {...settled}>
    <p className="quiet"><Theirs text={says} /></p>
    {source === null ? <>{loading}<OnlyBack onBack={onBack} /></> : <>
      {!isLookedAt && <ToRead one={one} source={source} />}
      {forWhom === 'all' ? <Ready roomId={roomId} isThere back="Back" isRead={!isLookedAt} source={source} about={{name, from: one.from, writer: one.from?.name ?? null, pictures}} onOther={onBack} onSent={close} /> : <>
        {isUpdate && <p>{UPDATES_YOURS}</p>}
        <div className="sheet-end">
          {error && <p className="error" role="alert">{error}</p>}
          <div className="answers">
            <button className="secondary" disabled={busy} onClick={onBack}>Back</button>
            <button className="primary" disabled={busy} onClick={add}>{busy ? 'One moment…' : 'Add'}</button>
          </div>
        </div>
      </>}
    </>}
  </div>
}
const OnlyBack = ({onBack}: {onBack: () => void}) => <div className="answers"><button className="secondary" onClick={onBack}>Back</button></div>

/** What needs a page of its own: which of two versions, code that they haven't looked at or that isn't here, and what everyone gets. */
const OnePicked = ({room, mine, forWhom, ...more}: Picked & {roomId: string; room: string; onBack: () => void; close: () => void}) => {
  const {own} = useExtensions()
  const {name} = mine
  const [chosen, setChosen] = useState(() => (own.versionsOf(name).length > 1 ? null : mine))
  return (
    <div ref={showFromTop} className="add-here">
      <Heading isNext>{forWhom === 'me' ? `Add “${plainly(name)}” to “${room}”?` : `Share “${plainly(name)}” with “${room}”?`}</Heading>
      {chosen ? <WithCode mine={chosen} forWhom={forWhom} {...more} />
        : <div className="send-extension"><WhichVersion name={name} list={own.list().filter(each => isSameName(each.name, name))} onChosen={one => setChosen({...mine, one, isLookedAt: true})} /><OnlyBack onBack={more.onBack} /></div>}
    </div>
  )
}

/** Adding one on a chat's page: one of theirs, which begins the list, or something new. */
export const AddHere = ({roomId, carried, mayShare, onPaste, onClose}: {roomId: string; carried: readonly RoomExtension[]; mayShare: boolean; onPaste: () => void; onClose: () => void}) => {
  const {own} = useExtensions()
  const room = plainly(useChatData(chat => chat.room(roomId)?.name ?? '', [roomId]))
  const canAsk = useSyncExternalStore(workshop.subscribe, workshop.where) === 'in'
  const all = useMine(roomId, carried)
  /** As it was when they pressed. It stays that, whatever the chat or another device does meanwhile. */
  const [picked, setPicked] = useState<Picked | null>(null)
  /** Which one is being added just for them, or couldn't be. */
  const [adding, setAdding] = useState<string | null>(null)
  const {busy, error, attempt} = useAttempt()
  const settled = useSettled<HTMLDivElement>()
  const title = `Add an extension to “${room}”`
  const addForMe = (mine: Mine, close: () => void) => {
    const {key, name, one} = mine
    setAdding(key)
    void attempt(async () => {
      const [known, ...others] = own.versionsOf(name)
      const source = known?.hash === one.hash && !others.length ? await own.code(one.hash) : null
      if (source === null) return setPicked({mine, forWhom: 'me'})
      await own.addIn(roomId, one, source)
      close()
    })
  }
  return (
    <Sheet label={title} wide onClose={onClose}>{close => (
      <div {...settled}>
        {picked ? <OnePicked key={`picked ${picked.mine.key}`} roomId={roomId} room={room} {...picked} onBack={() => setPicked(null)} close={close} /> : <div key="list" ref={showFromTop} className="add-here">
          <Heading>{title}</Heading>
          {!mayShare && <p>Only people whose role allows it can share extensions here. You can add one just for yourself.</p>}
          {own.asking() && <p>This device doesn’t use your extensions yet, so some may be missing here. <a className="chip" href={screenHref(SCREEN)}>Review them</a></p>}
          {!all && <p className="quiet" role="status">Checking what this chat has…</p>}
          {all && all.length > 0 && <>
            <h4>One of yours</h4>
            <ul className="yours">{all.map(mine => (
              <Row key={mine.key} mine={mine} mayShare={mayShare} busy={busy} isAdding={busy && adding === mine.key} error={adding === mine.key ? error : ''} onMe={event => {
                dropSecondTap(event)
                addForMe(mine, close)
              }} onAll={event => {
                dropSecondTap(event)
                setPicked({mine, forWhom: 'all'})
              }} />
            ))}</ul>
          </>}
          {all && <>
            <h4>Something new</h4>
            <ul className="actions">
              {canAsk && <li><button onClick={() => {
                close()
                pointing.pick(document.querySelector('.room') ?? document.body)
              }}>Ask Claude to make one</button></li>}
              <li><button onClick={event => {
                dropSecondTap(event)
                close()
                onPaste()
              }}>Paste code or choose a file</button></li>
            </ul>
          </>}
        </div>}
      </div>
    )}</Sheet>
  )
}
