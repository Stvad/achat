import {useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode} from 'react'
import {useExtensions, useScreenTitle, useWholeChat} from '@/app/context'
import {hrefNow, panelHref, useRoute} from '@/app/route'
import {dropSecondTap, settle} from '@/app/settled'
import type {ExtensionPicture, OwnExtension} from '@/chat/api'
import {isSameCode, isSameName, readClaims} from '../../../shared/extension'
import {listed} from '../listed'
import {useRoomNames} from '../roomNames'
import {useAttempt} from '../useAttempt'
import {ChangesOrAll} from './Changes'
import {ChatsToo, useChatsToo} from './ChatsToo'
import {Meanwhile, sendTo, type ChatToo, type Posted} from './chatsToo'
import {isMuchLeft} from './code'
import {Pictures, useLeftOut} from './Pictures'
import {Claim, Code, Danger, DangerAsBefore, FromAnother, Heading, LOOK, Named, OFF, PANEL, Theirs, ToDecide, Whose} from './Shown'
import {CalledOff, Progress, useTransfer} from './transfer'
import {useCodes, useElsewhere} from './useCodes'

/** What another version ends, wherever somebody decides about one. */
export const EndsThen = ({id, isBack = false}: {id: string; /** About going back, and not about the version on the page. */ isBack?: boolean}) => {
  const {own} = useExtensions()
  return own.answers.rooms(id).length > 0 && <p>The version you have may reply by itself. You’ll have to allow that again {isBack ? 'if you go back' : 'for this one'}.</p>
}
/** Says so, because nothing else tells an old version from a new one for sure. */
export const WasThere = ({id, source}: {id: string; source: string}) => {
  const {own} = useExtensions()
  const hash = own.previous(id)?.hash ?? null
  const codes = useCodes(hash === null ? [] : [hash])
  return isSameCode(codes?.get(hash ?? '') ?? '', source) && <p><b>You’ve had this version before.</b></p>
}

type Chosen = Extract<ChatToo, {is: 'mine' | 'other'}>

/** Another version of one that the person has: what changed, and one press for all places. It never says that it's newer, because the server says when a message was sent. */
export const Update = ({name, source, had, have, whose, pictures, brought, besides, alsoIn = [], isOneStep, isMine, isSent, warnings, edit, back, hold, onLeave, onKept, onDone}: {
  name: string
  source: string
  /** The one that they have: their own, or a chat's that's on. */
  had: OwnExtension
  /** Its code, or null if they never looked at that on this device. */
  have: string | null
  whose: OwnExtension['from']
  pictures: readonly ExtensionPicture[]
  /** Those that came with this version. */
  brought: readonly ExtensionPicture[]
  /** What the message says besides, such as who asked for it. */
  besides: string | null | undefined
  /** Chats that get it along with that, just for them, unless it works there already. */
  alsoIn?: readonly string[]
  /** It's surely from the same person as the one that they have. */
  isOneStep: boolean
  isMine: boolean
  /** As it came in a message, and not written or changed by the person. */
  isSent: boolean
  /** About who sent it. */
  warnings: ReactNode
  edit: (isBusy: boolean) => ReactNode
  /** Where they go on writing. Null where they only look. */
  back: (() => void) | null
  /** From the press until it's done, or has failed. */
  hold: (isHeld: boolean) => void
  onLeave: (event: MouseEvent) => void
  /** Theirs is this version, though not all of the chats have got it. */
  onKept: () => void
  /** All of it is done. Without the press if they've gone elsewhere meanwhile. */
  onDone: (id: string, event: MouseEvent | null) => void
}) => {
  const chat = useWholeChat()
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const {description} = readClaims(source)
  const {busy, error, attempt} = useAttempt()
  const transfer = useTransfer()
  const leftOut = useLeftOut()
  /** What the page was about when they pressed. Theirs is this version right afterwards, and nothing on the page may change by that. */
  const [pressed, setPressed] = useState<{had: OwnExtension; have: string | null; isOff: boolean; isThere: boolean; addsTo: readonly string[]} | null>(null)
  const before = pressed?.had ?? had
  const theirs = pressed ? pressed.have : have
  const chats = useChatsToo(name, source, {hash: before.hash, source: theirs})
  const [sendsPictures, setSendsPictures] = useState(true)
  /** The chats that have got it, until they leave the page: none gets a second message. Null for one that had it already. On the page they're called so once the press is over. */
  const sent = useRef<ReadonlyMap<string, Posted | null>>(new Map())
  const [has, setHas] = useState(sent.current)
  /** Those of them that their yes hasn't been about yet. */
  const unsaid = useRef<readonly Posted[]>([])
  const [result, setResult] = useState<ReadonlyMap<string, {chat: Chosen; why: Error}> | null>(null)
  const [rows, setRows] = useState(0)
  const place = useRef<HTMLElement>(null)
  // What has just come can be right under a finger.
  useLayoutEffect(() => {
    const page = chats.all && place.current?.closest('.extensions')
    if (page) settle(page)
  }, [chats.all])

  const isOnElsewhere = own.placesOf(name).some(({id, isOn}) => id !== before.id && isOn)
  const isOff = pressed?.isOff ?? (!before.carried && OFF.includes(own.state(before.id).kind))
  const notYetIn = () => alsoIn.filter(roomId => !own.placesOf(name).some(({isOn, rooms}) => isOn && (rooms?.includes(roomId) ?? true)))
  const addsTo = pressed?.addsTo ?? notYetIn()
  /** What's off elsewhere stays off when they only want it in one more chat. */
  const turnsOn = isOff && !isOnElsewhere && !addsTo.length
  /** By now, such as from another device, which can have it without its code being here. Not one that still waits for their yes on this device. */
  const isInAll = useElsewhere(name, source) === 'stays' && own.state(had.id).kind !== 'new'
  const isThere = pressed?.isThere ?? (have === null ? isInAll : isSameCode(have, source))
  useScreenTitle(useRoute().screen === LOOK ? isThere && !isOff ? 'Extension' : 'Update' : null)
  const isRenamed = !isSameName(own.nameOf(before), name)
  const isOlder = whose?.sentAt !== undefined && before.from?.sentAt !== undefined && whose.sentAt < before.from.sentAt

  /** The yes comes last, in one step. Until then theirs goes on everywhere, so a failure leaves nothing running that they didn't say yes to, and by then it's known which
   *  chats have it: in the others, theirs takes the place of the chat's. */
  const share = async (chosen: readonly Chosen[]) => {
    const [got, failed] = [new Map(sent.current), new Map<string, {chat: Chosen; why: Error}>()]
    const say = async () => {
      const about = {name, source, from: whose, ...(brought.length && {pictures: brought}), posted: unsaid.current}
      if (before.carried || result) await own.putInAll(about)
      else await own.put({...about, rooms: before.rooms, isOff: isOff && !turnsOn}, before.id, before)
      unsaid.current = []
      for (const roomId of notYetIn()) await own.addIn(roomId, own.versionsOf(name)[0], source)
    }
    const left = chosen.filter(({roomId}) => !got.has(roomId))
    if (left.length) await own.mayAdd({name, source, from: whose}, left.map(({roomId, there}) => ({roomId, id: there.before!.id})))
    let calledOff: CalledOff | null = null
    for (const each of left) {
      try {
        if (calledOff) throw calledOff
        const posted = await leftOut(onLeftOut => transfer.follow(following => sendTo(chat, each, {name, source, pictures, sendsPictures}, {...following, onLeftOut}), got.size > 0))
        if (posted) unsaid.current = [...unsaid.current, posted]
        sent.current = got.set(each.roomId, posted)
      } catch (why) {
        if (why instanceof CalledOff) {
          if (!got.size) throw why // nobody has it, so nothing has happened
          calledOff = why
        }
        failed.set(each.roomId, {chat: each, why: why as Error})
      }
    }
    await say()
    onKept()
    return failed
  }
  const update = async (event: MouseEvent) => {
    dropSecondTap(event)
    const here = hrefNow()
    hold(true)
    setPressed({had: before, have: theirs, isOff, isThere, addsTo})
    const isDone = await attempt(async () => {
      const failed = await share(chats.chosen)
      if (!failed.size) return onDone(before.id, hrefNow() === here ? event : null)
      setHas(sent.current)
      setResult(failed)
    })
    if (isDone) return
    setHas(sent.current)
    hold(false)
    setPressed(null)
  }
  const tryAgain = (event: MouseEvent, chosen: Chosen) => {
    dropSecondTap(event)
    void attempt(async () => {
      const failed = await share([chosen])
      setResult(new Map([...result!].filter(([roomId]) => roomId !== chosen.roomId).concat([...failed])))
    }).then(() => setHas(sent.current))
  }
  const haveIt = <><Theirs text={listed([...has.keys()].map(nameOf))} /> {has.size === 1 ? 'has' : 'have'}</>

  if (result) return (
    <section key="result">
      <Named name={name} isNext />
      <p role="status">Yours is updated.{has.size > 0 && <> {haveIt} it.</>}</p>
      {[...result.values()].map(({chat: each, why}) => {
        const room = <Theirs text={nameOf(each.roomId)} />
        return <p key={each.roomId} role="alert">{room} couldn’t be updated. {why.message} {why instanceof Meanwhile ? <a className="chip" href={panelHref(each.roomId, PANEL)}>Take a look</a>
          : <button className="chip" disabled={busy} onClick={event => tryAgain(event, each)}>Try {room} again</button>}</p>
      })}
      {error && <p className="error" role="alert">{error}</p>}
      <Progress transfer={transfer} />
      <div className="answers"><span /><button className="primary" disabled={busy} onClick={event => onDone(before.id, event)}>Close</button></div>
    </section>
  )
  const chosen = chats.chosen.filter(({roomId}) => !has.has(roomId))
  const isNothing = isThere && !isOff && !chosen.length && !has.size && !addsTo.length
  const keeping = isRenamed ? own.placesOf(own.nameOf(before)).flatMap(({carried, isOn}) => (carried && isOn ? [nameOf(carried.roomId)] : [])) : []
  return (
    <section key="update" ref={place}>
      <ToDecide rows={rows} decision={<>
        {edit(busy)}
        {warnings}
        {!isThere && !isMine && whose && before.from?.id !== whose.id && <FromAnother than={before.from} />}
        {!isThere && (isOneStep ? <DangerAsBefore /> : <Danger />)}
        {error && <p className="error" role="alert">{error}{has.size > 0 && <> {haveIt} this version already.{!isThere && ' Yours isn’t updated yet.'}</>}</p>}
        <Progress transfer={transfer} />
        <div className="answers">
          {back ? <button className="secondary" disabled={busy} onClick={back}>Back</button> : <button className="secondary" disabled={busy} onClick={onLeave}>{isThere ? 'Close' : 'Keep mine'}</button>}
          {!isNothing && <button className="primary" disabled={busy || !chats.all} onClick={event => void update(event)}>{busy ? 'One moment…'
            : isThere && addsTo.length && !chosen.length ? 'Add' : isThere && isOff && !chosen.length ? 'Turn on' : `${isOlder ? 'Use this version' : 'Update'}${turnsOn ? ' and turn on' : addsTo.length ? ' and add' : ''}`}</button>}
        </div>
      </>}>
        {isThere ? <Named name={name} isNext /> : <Heading isNext>Update “<Theirs text={name} />”?</Heading>}
        {isThere && <p>You have this version.{addsTo.length > 0 && <> You can add it to <Theirs text={listed(addsTo.map(nameOf))} />, just for you.</>}</p>}
        {isRenamed ? <p><b>This replaces “<Theirs text={own.nameOf(before)} />”, which you have,</b> on all your devices.{keeping.length > 0 && <> With another name it’s another extension. <Theirs text={listed(keeping)} /> {keeping.length === 1 ? 'keeps' : 'keep'} “<Theirs text={own.nameOf(before)} />”.</>}</p>
          : !isThere && theirs !== null && !isMuchLeft(theirs, source) && <p><b>This looks like a different extension with the same name.</b></p>}
        {isOlder && !isThere && <p><b>This was sent before the version you have.</b></p>}
        <WasThere id={before.id} source={source} />
        {theirs !== null && !isThere ? <ChangesOrAll before={theirs} now={source} onRows={setRows} /> : <Code source={source} isFolded onFold={isOpen => setRows(isOpen ? Infinity : 0)} />}
        {description && <Claim title="What the author says">{description}</Claim>}
        <Pictures pictures={pictures} />
        <Whose from={whose} />
        {besides && <Claim title="The rest of the message"><Theirs text={besides} /></Claim>}
        {isSent && !isThere && before.from?.isChanged && <p><b>You’ve changed the version you have yourself.</b> Your changes aren’t in this one, so updating drops them.</p>}
        <EndsThen id={before.id} />
        {!isThere && addsTo.length > 0 && <p>It’s also added to <Theirs text={listed(addsTo.map(nameOf))} />, just for you.</p>}
        <ChatsToo chats={chats} has={has} isThere={isThere} name={name} source={source} pictures={pictures} writer={whose && !isMine ? whose.name : null} disabled={busy} sendsPictures={sendsPictures} onSendPictures={setSendsPictures} />
      </ToDecide>
    </section>
  )
}
