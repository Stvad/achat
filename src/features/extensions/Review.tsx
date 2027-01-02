import {useEffect, useMemo, useState, type MouseEvent, type ReactNode} from 'react'
import {useExtensions, useStill} from '@/app/context'
import {hrefNow, screenHref} from '@/app/route'
import {dropSecondTap} from '@/app/settled'
import type {ExtensionPicture, OwnExtension, TrustIssue} from '@/chat/api'
import {isSameName, readClaims} from '../../../shared/extension'
import {useRoomNames} from '../roomNames'
import {useAttempt} from '../useAttempt'
import {hasNameless, placesIn} from './card'
import {isMuchLeft} from './code'
import {AskForWhom, type ForWhom} from './ForWhom'
import {OfferButton, useOffer, WhatHappens} from './Offer'
import {Pictures} from './Pictures'
import {Claim, Code, Danger, FromAnother, Heading, SCREEN, Theirs, ToDecide, Whose} from './Shown'
import {Progress} from './transfer'
import {EndsThen, Update, WasThere} from './Update'
import {useAgreed, useElsewhere, useKnownRooms} from './useCodes'
import {useIsUnverified} from './useIsUnverified'
import {asEarlier, useOwnPictures} from './usePictures'
import {fromOf, isFromSame} from './versions'

/** Code that somebody decides about. `replacing` is the id of the extension that it's a new version of, also with another name. Without that, its name says so. */
export interface Proposal {
  source: string
  replacing: string | null
  rooms: readonly string[] | null
  /** Kept too, or “in one conversation” would turn into everywhere if achat is closed before one is chosen. Older ones don't have it. */
  forWhom?: ForWhom
  /** Who sent the message that this code is from, and the code as it was there. `isEdited` is by this person, `isMessageChanged` by the sender. `isOnlyHere`
   *  if it can't be had from there any more. */
  from?: {name: string; id: string; mine?: boolean; encrypted: boolean; trustIssue: TrustIssue | null; besides?: string | null; isEdited?: boolean; original?: string; isOnlyHere?: boolean; sentAt?: number; isMessageChanged?: boolean}
  /** The chat that they have it from, if it's to be for everywhere now. */
  onlyIn?: string
  /** What came with the code, as it was sent. */
  pictures?: readonly ExtensionPicture[]
  /** The conversation that the person came from. */
  here?: string | null
}
/** Where the person decides whether this device follows their list. */
export const ASKED = 'asked-about-extensions'

/** The one of their own that a new version with this name is for. They can have it for several chats, and all of them get it. */
export const mineOf = (own: readonly OwnExtension[], name: string | null) => {
  const all = own.filter(each => isSameName(each.name, name))
  return all.find(({rooms}) => !rooms) ?? all.at(0)
}

const NO_PICTURES: readonly ExtensionPicture[] = []

interface Parts {
  name: string
  proposal: Proposal
  /** Whose it is, as far as achat knows. */
  whose: OwnExtension['from']
  from: Proposal['from']
  pictures: readonly ExtensionPicture[]
  brought: readonly ExtensionPicture[]
  warnings: ReactNode
  isSent: boolean
  /** From the press until it's done, or has failed: they have it by then, and the page stays what it is all the same. */
  hold: (isHeld: boolean) => void
  onLeave: (event: MouseEvent) => void
}

/** One that they don't have yet. With `mine`, it's one of theirs that gets more chats. */
const Add = ({name, proposal: {source, rooms, forWhom: chosen, here, onlyIn}, whose, from, pictures, brought, warnings, isSent, mine, edit, hold, onLeave, back, onChange, onAdded, onShared}: Parts & {
  mine: OwnExtension | undefined
  edit: (isBusy: boolean) => ReactNode
  back: (() => void) | null
  onChange: (change: Pick<Proposal, 'forWhom' | 'rooms'>) => void
  /** Without the press if they've gone elsewhere meanwhile. */
  onAdded: (id: string, event: MouseEvent | null) => void
  onShared: () => void
}) => {
  const {own} = useExtensions()
  const {rooms: known} = useRoomNames()
  const {description} = readClaims(source)
  const {busy, error, attempt} = useAttempt()
  const forWhom = chosen === 'all' ? 'all' : rooms !== null || chosen === 'one' ? 'one' : 'me'
  const [nth, setNth] = useState(0)
  const [rowsOpen, setRowsOpen] = useState(0)
  /** The same if it's tried again, or there would be two. */
  const [newId] = useState(() => crypto.randomUUID())
  const elsewhere = useElsewhere(name, source, mine?.id)
  const offered = forWhom === 'all' ? {name, source, from: whose, pictures} : null
  const offering = useOffer(rooms?.[0] ?? null, offered, nth)
  /** What's being done goes by what was chosen before. */
  const isBusy = busy || offering.isSending
  const hasFailed = (error || offering.error) !== ''
  useEffect(() => {
    if (isBusy || hasFailed) hold(isBusy)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isBusy, hasFailed])
  const add = (event: MouseEvent) => {
    dropSecondTap(event)
    const here = hrefNow()
    void attempt(async () => {
      const id = mine?.id ?? newId
      await own.put({name, source, rooms, from: whose, ...(brought.length && {pictures: brought})}, id, mine)
      onAdded(id, hrefNow() === here ? event : null)
    })
  }
  return (
    <section key="add">
      <ToDecide rows={rowsOpen} decision={<>
        {edit(isBusy)}
        {warnings}
        <Danger />
        {(error || offering.error) && <p className="error" role="alert">{error || offering.error}</p>}
        <Progress transfer={offering.transfer} />
        <div className="answers">
          {back ? <button className="secondary" disabled={isBusy} onClick={back}>Back</button> : <button className="secondary" disabled={isBusy} onClick={onLeave}>Not now</button>}
          {forWhom === 'all' ? <OfferButton offering={offering} onSent={onShared} />
            : <button className="primary" disabled={isBusy || (forWhom === 'one' && rooms === null)} onClick={add}>Add</button>}
        </div>
      </>}>
        <Heading isNext>{onlyIn === undefined ? <>Add “<Theirs text={name} />”?</> : <>Use “<Theirs text={name} />” in more chats?</>}</Heading>
        {onlyIn === undefined && <p>{hasNameless(own) ? 'achat can’t tell yet whether you have this.' : 'You don’t have this yet.'} Nothing runs until you add it.</p>}
        {description ? <Claim title="What the author says">{description}</Claim> : <p className="quiet">The author hasn’t said what it does.</p>}
        <Pictures pictures={pictures} />
        <Whose from={whose} />
        {isSent && from?.besides && <Claim title="The rest of the message"><Theirs text={from.besides} /></Claim>}
        <AskForWhom answer={forWhom} rooms={rooms} here={known.find(({id}) => id === here)?.id ?? null} disabled={isBusy} onAnswer={(next, chosen) => {
          setNth(nth + 1)
          onChange({forWhom: next, rooms: chosen})
        }} />
        {onlyIn !== undefined && forWhom === 'me' && <p>So far, achat gave “<Theirs text={name} />” only this chat. Now it gets all your chats.</p>}
        {forWhom !== 'all' && elsewhere === 'updated' && <p>This updates yours, wherever you have it.</p>}
        {offered && rooms && <WhatHappens offering={offering} offered={offered} writer={whose && !from?.mine ? whose.name : null} />}
        {mine && <EndsThen id={mine.id} />}
        {mine && <WasThere id={mine.id} source={source} />}
        <Code source={source} isFolded onFold={isOpen => setRowsOpen(isOpen ? Infinity : 0)} />
      </ToDecide>
    </section>
  )
}

/** What somebody reads before they say yes to code: the page for adding one, or for updating the one that they have with its name. `isSent` if it's as it came in a message. */
export const Review = ({name, proposal, isSent, onEdit, back, onLeave, onChange, onKept = () => {}, onDone, onShared}: {
  name: string
  proposal: Proposal
  isSent: boolean
  onEdit: () => void
  /** To the code, for whoever wrote or changed it. Null for what was sent. */
  back: (() => void) | null
  onLeave: (event: MouseEvent) => void
  onChange: (proposal: Proposal) => void
  /** They have it from now on, though the page stays, because some chats didn't get it. */
  onKept?: () => void
  /** Without the press if they've gone elsewhere meanwhile. */
  onDone: (id: string, event: MouseEvent | null, isNew: boolean) => void
  /** It's in a chat now, and achat leads there. */
  onShared: () => void
}) => {
  const {own} = useExtensions()
  const {source, replacing, onlyIn} = proposal
  const inChats = placesIn(own, name).filter(({carried, isOn}) => carried && isOn)
  useKnownRooms(inChats.map(({carried}) => carried!))
  const findHad = () => {
    const mine = own.list().find(({id}) => id === replacing) ?? mineOf(own.list(), name)
    const inChat = inChats.at(0)
    return {mine, had: onlyIn === undefined ? mine ?? own.whole().find(({id}) => id === inChat?.id) : undefined}
  }
  const now = findHad()
  const [held, setHeld] = useState<typeof now | null>(null)
  const {mine, had} = held ?? now
  const hold = (isHeld: boolean) => setHeld(isHeld ? held ?? now : null)
  const have = useAgreed(had?.id)
  /** Not once there's other code in its place. */
  const isTheirs = useMemo(() => proposal.from?.original === undefined || isMuchLeft(proposal.from.original, source), [proposal.from?.original, source])
  const from = isTheirs ? proposal.from : undefined
  const {isUnverified, isLooking} = useIsUnverified(from)
  /** Whoever changes the one that they have goes on with its author's code, as long as much of it is left. */
  const isOfMine = !proposal.from && replacing !== null && typeof have === 'string' && !!had?.from && isMuchLeft(have, source)
  const whose = from ? fromOf({...from, isChanged: from.isEdited}, {...from, isUnverified}) : isOfMine ? {...had.from!, isChanged: true} : null
  const brought = !from || !proposal.pictures?.length ? NO_PICTURES : source === from.original ? proposal.pictures : asEarlier(proposal.pictures)
  const hadPictures = useOwnPictures(brought.length ? null : had ?? mine)
  const pictures = brought.length ? brought : asEarlier(hadPictures)
  const isElsewhere = useStill(own.asking()?.items.some(each => !each.carried && isSameName(each.name, name)) ?? false)
  /** The short warning is for a new version as it was sent, surely from whom the one before is. Not for one's own message, which can have pasted code, nor for one that they
   *  have from a chat: they said yes to that one there. */
  const mayBeOneStep = !!had && !had.carried && isSent && !from?.isMessageChanged && !from?.mine
  const isOneStep = mayBeOneStep && typeof have === 'string' && isFromSame(had.from, whose)
  const isWaiting = !!had && (have === undefined || (mayBeOneStep && isLooking && isFromSame(had.from, whose && {...whose, isSure: true})))
  const warnings = <>
    {from?.isMessageChanged && <p>This message was edited after it was sent.</p>}
    {from?.trustIssue && <p className={from.trustIssue.level === 'warning' ? 'error' : 'quiet'}>{from.trustIssue.text}. Someone else could have written this, including the code.</p>}
    {from?.encrypted && !from.trustIssue && isUnverified && <p><b>You haven’t verified <Theirs text={whose!.name} />.</b> Someone else could have sent this in their name.</p>}
    {from && !from.encrypted && <p className="error"><b>achat can’t tell who wrote this.</b> The chat it’s from isn’t encrypted, so its server could have changed the code or made all of it up. Read the code first, even if this looks like the answer you asked for.</p>}
    {isElsewhere && <p><b>You have an extension called “<Theirs text={name} />” on another device.</b> Decide first whether this device uses your extensions. <button className="chip" onClick={() => {
      const asked = document.getElementById(ASKED)
      if (asked) asked.scrollIntoView()
      else location.hash = screenHref(SCREEN)
    }}>Decide</button></p>}
    {!had && mine && whose && !from?.mine && mine.from?.id !== whose.id && <FromAnother than={mine.from} />}
  </>
  if (isWaiting && !held) return <p key="waiting" className="quiet" role="status">One moment…</p>
  const parts: Parts = {name, proposal, whose, from, pictures, brought, warnings, isSent, hold, onLeave}
  const edit = (isBusy: boolean) => isSent && <div className="choices"><button className="chip" disabled={isBusy} onClick={onEdit}>Edit the code</button></div>
  return had ? <Update key="update" {...parts} {...{source, had, have: have ?? null, isOneStep, isMine: from?.mine === true}} besides={isSent ? from?.besides : null} edit={edit} back={back} onKept={onKept} onDone={(id, event) => onDone(id, event, false)} />
    : <Add key="add" {...parts} mine={mine} edit={edit} back={back} onChange={change => onChange({...proposal, ...change})} onAdded={(id, event) => onDone(id, event, true)} onShared={onShared} />
}
