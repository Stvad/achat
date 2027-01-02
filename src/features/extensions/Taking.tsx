import {useEffect, useState} from 'react'
import {useChat, useExtensions, useStill, useWholeChat} from '@/app/context'
import {Settled} from '@/app/settled'
import type {CameVersion, RoomExtension, RoomPerson} from '@/chat/api'
import {readClaims} from '../../../shared/extension'
import {useAttempt} from '../useAttempt'
import {useRoomNames} from '../roomNames'
import {Changes} from './Changes'
import {inTime, SOON_MS} from './inTime'
import {Code, Theirs} from './Shown'
import {useCodes} from './useCodes'

type Own = ReturnType<typeof useExtensions>['own']
interface About {
  roomId: string
  extension: RoomExtension
}
/** What's on, as the person sees it, and which version that is (`ExtensionCode`). */
interface Offered {
  name: string
  source: string
  version: string
}
/** Each with their id, or a name could pass for somebody else's. */
const People = ({all}: {all: readonly Pick<RoomPerson, 'id' | 'name'>[]}) => (
  <ul className="people-told">{all.map(({id, name}) => <li key={id}><Theirs text={name} /> <small className="quiet"><Theirs text={id} /></small></li>)}</ul>
)

/** Who may change what the conversation has: whether the person may, and which of the others they've verified. Null if that can't be found out. */
const useWhoMay = (roomId: string): {isMine: boolean; verified: readonly RoomPerson[]; others: readonly RoomPerson[]} | null | undefined => {
  const chat = useWholeChat()
  const [found, setFound] = useState<ReturnType<typeof useWhoMay>>()
  useEffect(() => {
    let left = false
    const look = async () => {
      const all = await chat.roomExtensions.whoMayChange(roomId)
      const may = all.filter(({me}) => !me)
      const trust = await Promise.all(may.map(({id}) => inTime(chat.identities.look(id), SOON_MS).then(identity => identity.trust, () => null)))
      return {isMine: all.length > may.length, verified: may.filter((_, i) => trust[i] === 'verified'), others: may.filter((_, i) => trust[i] !== 'verified')}
    }
    inTime(look(), 2 * SOON_MS).then(who => left || setFound(who), error => {
      console.warn('Who may change the extensions of a conversation isn’t known', error)
      if (!left) setFound(null)
    })
    return () => { left = true }
  }, [chat, roomId])
  return found
}

/** Everything that the person says yes to. */
const Question = ({roomId, extension, offered: {name, source, version}, onDone}: About & {offered: Offered; onDone: () => void}) => {
  const {own} = useExtensions()
  const room = useRoomNames().nameOf(roomId)
  const who = useWhoMay(roomId)
  const {busy, error, attempt} = useAttempt()
  const allow = () => attempt(async () => {
    await own.ofRooms.taking.allow(roomId, extension, {source, version, people: who!.verified.map(({id}) => id)})
    onDone()
  })
  if (who === undefined) return <p className="quiet">Loading…</p> // or the buttons would move under a finger
  const known = own.ofRooms.taking.version(roomId, extension)
  const isPossible = known === version && who !== null && who.verified.length > 0
  return (
    <div className="asked" role="group" aria-label="Update without asking?">
      <h3>Let “<Theirs text={name} />” in “<Theirs text={room} />” update without asking you?</h3>
      {isPossible ? <>
        <p><b>New code will run before you’ve seen it,</b> on all your devices, whenever achat is open and you’ve opened this chat since it started. It can do anything you can do in achat: read all your chats and what you type, pass it on, and write as you. Going back to an older version doesn’t undo what it did.</p>
        <p>This is for new versions by:</p>
        <People all={who.verified} />
        <p>They may change extensions in this chat, and you’ve verified them. Anyone who gets into one of their accounts can do the same, and so can any extension that one of them runs. If they update without asking too, harmful code can spread from one person to the next.</p>
        {who.others.length > 0 && <><p>You’ll still be asked about versions by these people, because you haven’t verified them:</p><People all={who.others} /></>}
        <p className="quiet">You’ll still be asked about versions by anyone else, including people who only get permission later. achat shows you afterwards what changed, unless that code hides it. Turning this extension off ends this.</p>
      </> : known !== version ? <p>{known ? 'The server now calls this a different version than when you turned it on. So achat can’t tell which one you have, and has to ask you about new ones.' : 'Turn this extension off and on again first. Then achat knows for sure which version you have.'}</p>
        : who === null ? <p>achat couldn’t find out who may change extensions in this chat. Try again later.</p>
        : who.others.length ? <><p>This works only with people you’ve verified. You haven’t verified those who may change extensions in this chat:</p><People all={who.others} /></>
          : <p>{who.isMine ? 'Only you can change extensions in this chat.' : 'Nobody can change extensions in this chat at the moment.'}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={onDone}>{isPossible ? 'Always ask me' : 'Close'}</button>
        {isPossible && <button className="primary" disabled={busy} onClick={() => void allow()}>Allow</button>}
      </div>
    </div>
  )
}

/** Whether new versions of a conversation's extension ask. `offered` is null where the person can't choose that they needn't. Asking again
 *  is always there. */
export const Taking = ({offered, ...about}: About & {offered: Offered | null}) => {
  const chat = useChat()
  const {own} = useExtensions()
  const {roomId, extension} = about
  const ids = own.ofRooms.taking.people(roomId, extension)
  const [isAsking, setAsking] = useState(false)
  const [names, setNames] = useState<readonly RoomPerson[]>([])
  const {error, attempt} = useAttempt()
  const isTaking = ids !== null
  useEffect(() => {
    let left = false
    if (isTaking) chat.people.inRoom(roomId).then(all => left || setNames(all), error => console.warn('Who is in the room isn’t known', error))
    return () => { left = true }
  }, [chat, roomId, isTaking])
  if (!ids && !offered) return null
  if (isAsking && offered) return <Settled><Question {...about} offered={offered} onDone={() => setAsking(false)} /></Settled>
  if (!ids) return <div className="choices"><button className="chip" onClick={() => setAsking(true)}>Update without asking…</button></div>
  return (
    <div className="taking">
      <div className="where">
        <span>Updates without asking, if the new version is by:</span>
        <button className="chip" onClick={() => void attempt(async () => own.ofRooms.taking.stop(roomId, extension))}>Always ask me first</button>
      </div>
      <People all={ids.map(id => ({id, name: names.find(each => each.id === id)?.name ?? 'Someone who isn’t in this chat now'}))} />
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

/** Why one that needn't have asked does so now. */
export const AsksNow = ({roomId, id, name}: {roomId: string; id: string; name: string}) => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  return own.ofRooms.taking.hasEnded(roomId, {id}) && <p>“<Theirs text={name} />” asks you before it updates now, because you also have it outside “<Theirs text={nameOf(roomId)} />”.</p>
}

type News = ReturnType<Own['ofRooms']['taking']['news']>[number]
/** One that came before the last. Its code ran, too. */
const Between = ({roomId, id, version}: {roomId: string; id: string; version: CameVersion}) => {
  const {own} = useExtensions()
  const [source, setSource] = useState<string | null>(null)
  const {busy, error, attempt} = useAttempt()
  return (
    <>
      <button className="chip" disabled={busy} onClick={() => (source === null ? void attempt(async () => setSource(await own.ofRooms.taking.codeOf(roomId, {id}, version))) : setSource(null))}>{source === null ? 'Show code' : 'Hide code'}</button>
      {error && <p className="error" role="alert">{error}</p>}
      {source !== null && <Code source={source} />}
    </>
  )
}
/** What came of one extension: whose, what changed since the last version that they know, and the way back to that. */
const Came = ({news: {roomId, id, came, known, wasOff, hash, isUntold, isOn, isWaiting, isOwn}, isElsewhere}: {news: News; isElsewhere: boolean}) => {
  const {own: {answers, ofRooms, ofRooms: {taking}}} = useExtensions()
  const {nameOf} = useRoomNames()
  const codes = useCodes([...new Set([...(known ? [known] : []), hash])])
  const {busy, error, attempt} = useAttempt()
  if (!codes) return <p className="quiet">Loading…</p>
  const [before, now] = [known && codes.get(known), codes.get(hash)]
  const {name} = readClaims(now ?? before ?? '')
  const isOther = isUntold && known !== hash
  const isOffThen = wasOff && !isOwn // their own isn't touched
  return (
    <section className="asked" aria-label="Updated without asking">
      <p><b>{name ? <>“<Theirs text={name} />”</> : 'An extension'}{isElsewhere && <> in “<Theirs text={nameOf(roomId)} />”</>} got {came.length === 1 ? 'a new version' : `${came.length} new versions`} without asking you, as you chose.</b>{isWaiting && ' The last one isn’t running on this device yet, because you’ve chosen since then to be asked.'}</p>
      <ol className="people-told">{came.map((version, i) => (
        <li key={version.version}>By <Theirs text={version.name} /> <small className="quiet"><Theirs text={version.by} /></small>{(i < came.length - 1 || !isUntold) && <Between roomId={roomId} id={id} version={version} />}</li>
      ))}</ol>
      {!isUntold ? <p>You have a different version now.</p> : !before || !now ? <p>achat can’t show what changed, because this device doesn’t have {before ? 'the new code' : 'the version you last looked at'}.</p>
        : known === hash ? <p>The code is the same again as in the version you last looked at.</p> : <Changes before={before} now={now} since="the version you last looked at" otherwise={<Code source={now} />} />}
      {before && isOn && isOther && <p className="quiet">{isOwn ? 'You have the version before as your own, too, and it works here as well. If you go back, only that one does.'
        : `${isOffThen ? 'If you go back, you’ll have the version before, just for yourself, and it’s off.' : `If you go back, you’ll use the version before in ${isElsewhere ? 'that' : 'this'} chat, just for yourself.`} The chat’s next versions ask you first.`}</p>}
      {isUntold && isOn && !isWaiting && answers.isPossible(ofRooms.idOf(roomId, {id})) && !answers.rooms(ofRooms.idOf(roomId, {id})).length && <p>It can’t reply by itself until you allow that for this version.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        {before && isOn && isOther ? <button className="secondary" disabled={busy} onClick={() => void attempt(() => taking.goBack(roomId, {id}, came))}>Go back to the version before{isOffThen && ' (off)'}</button> : <span />}
        {!isWaiting && (now || !isUntold || !isOn) && <button className="primary" disabled={busy} onClick={() => void attempt(async () => taking.told(roomId, {id}, came))}>OK</button>}
      </div>
    </section>
  )
}
/** It goes by what the person's devices keep, so it's there also once the conversation has no such extension any more, or they've left it.
 *  Without `roomId`, those of all conversations. Each belongs right into what holds them and everything below (`useSettled`). */
export const AllThatCame = ({roomId}: {roomId?: string}) => {
  const news = useStill(useExtensions().own.ofRooms.taking.news())
  return news.filter(each => roomId === undefined || each.roomId === roomId)
    .map(each => <Came key={`${each.roomId} ${each.id} ${each.eventId}`} news={each} isElsewhere={roomId === undefined} />)
}
