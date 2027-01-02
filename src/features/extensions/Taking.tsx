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
import * as texts from './texts'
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
  if (who === undefined) return <p className="quiet">{texts.loading}</p> // or the buttons would move under a finger
  const known = own.ofRooms.taking.version(roomId, extension)
  const isPossible = known === version && who !== null && who.verified.length > 0
  return (
    <div className="asked" role="group" aria-label={texts.askWithoutAsking}>
      <h3><Theirs text={texts.askWithoutAskingIn(name, room)} /></h3>
      {isPossible ? <>
        <p><b>{texts.runsBeforeSeen}</b> {texts.runsBeforeSeenMeans}</p>
        <p>{texts.forVersionsBy}</p>
        <People all={who.verified} />
        <p>{texts.theirAccounts}</p>
        {who.others.length > 0 && <><p>{texts.stillAskedAbout}</p><People all={who.others} /></>}
        <p className="quiet">{texts.stillAskedAboutOthers}</p>
      </> : known !== version ? <p>{known ? texts.serverCallsItOther : texts.turnOffAndOn}</p>
        : who === null ? <p>{texts.unknownWhoMay}</p>
        : who.others.length ? <><p>{texts.onlyVerified}</p><People all={who.others} /></>
          : <p>{who.isMine ? texts.onlyYouMay : texts.nobodyMay}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={onDone}>{isPossible ? texts.alwaysAsk : texts.close}</button>
        {isPossible && <button className="primary" disabled={busy} onClick={() => void allow()}>{texts.allow}</button>}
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
  if (!ids) return <div className="choices"><button className="chip" onClick={() => setAsking(true)}>{texts.updateWithoutAsking}</button></div>
  return (
    <div className="taking">
      <div className="where">
        <span>{texts.withoutAskingIfBy}</span>
        <button className="chip" onClick={() => void attempt(async () => own.ofRooms.taking.stop(roomId, extension))}>{texts.alwaysAskFirst}</button>
      </div>
      <People all={ids.map(id => ({id, name: names.find(each => each.id === id)?.name ?? texts.notInChatNow}))} />
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

/** Why one that needn't have asked does so now. */
export const AsksNow = ({roomId, id, name}: {roomId: string; id: string; name: string}) => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  return own.ofRooms.taking.hasEnded(roomId, {id}) && <p><Theirs text={texts.asksNow(name, nameOf(roomId))} /></p>
}

type News = ReturnType<Own['ofRooms']['taking']['news']>[number]
/** One that came before the last. Its code ran, too. */
const Between = ({roomId, id, version}: {roomId: string; id: string; version: CameVersion}) => {
  const {own} = useExtensions()
  const [source, setSource] = useState<string | null>(null)
  const {busy, error, attempt} = useAttempt()
  return (
    <>
      <button className="chip" disabled={busy} onClick={() => (source === null ? void attempt(async () => setSource(await own.ofRooms.taking.codeOf(roomId, {id}, version))) : setSource(null))}>{source === null ? texts.showCode : texts.hideCode}</button>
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
  if (!codes) return <p className="quiet">{texts.loading}</p>
  const [before, now] = [known && codes.get(known), codes.get(hash)]
  const {name} = readClaims(now ?? before ?? '')
  const which = name ? `“${name}”` : texts.anExtension
  const isOther = isUntold && known !== hash
  const isOffThen = wasOff && !isOwn // their own isn't touched
  return (
    <section className="asked" aria-label={texts.updatedWithoutAsking}>
      <p><b><Theirs text={texts.gotVersions(isElsewhere ? texts.oneIn(which, nameOf(roomId)) : which, came.length)} /></b>{isWaiting && ` ${texts.lastNotRunning}`}</p>
      <ol className="people-told">{came.map((version, i) => (
        <li key={version.version}><Theirs text={texts.byWhom(version.name)} /> <small className="quiet"><Theirs text={version.by} /></small>{(i < came.length - 1 || !isUntold) && <Between roomId={roomId} id={id} version={version} />}</li>
      ))}</ol>
      {!isUntold ? <p>{texts.differentNow}</p> : isWaiting && !now ? null : !before || !now ? <p>{before ? texts.cannotShowWithoutNew : texts.cannotShowWithoutOld}</p>
        : known === hash ? <p>{texts.sameAgain}</p> : <Changes before={before} now={now} since={texts.versionLastLookedAt} otherwise={<Code source={now} />} />}
      {before && isOn && isOther && <p className="quiet">{`${isOffThen ? texts.ifBackOff : isElsewhere ? texts.ifBackThere : texts.ifBack} ${texts.nextOnesAsk}`}</p>}
      {isUntold && isOn && !isWaiting && answers.isPossible(ofRooms.idOf(roomId, {id})) && !answers.rooms(ofRooms.idOf(roomId, {id})).length && <p>{texts.allowRepliesForThis}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        {before && isOn && isOther ? <button className="secondary" disabled={busy} onClick={() => void attempt(() => taking.goBack(roomId, {id}, came))}>{texts.goBackTo(texts.versionBefore)}{isOffThen && ` ${texts.ifOff}`}</button> : <span />}
        {!isWaiting && (now || !isUntold || !isOn) && <button className="primary" disabled={busy} onClick={() => void attempt(async () => taking.told(roomId, {id}, came))}>{texts.ok}</button>}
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
