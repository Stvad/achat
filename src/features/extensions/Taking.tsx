import {useEffect, useState} from 'react'
import {useChat, useExtensions, useWholeChat} from '@/app/context'
import {Settled} from '@/app/settled'
import type {RoomExtension, RoomPerson} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {useRoomNames} from '../roomNames'
import {Changes} from './Changes'
import {inTime, SOON_MS} from './inTime'
import {Theirs} from './Shown'
import {useCodes} from './useCodes'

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

/** Who else may change what the conversation has, and which of them the person has verified. Null if that can't be found out. */
const useWhoMay = (roomId: string): {verified: readonly RoomPerson[]; others: readonly RoomPerson[]} | null | undefined => {
  const chat = useWholeChat()
  const [found, setFound] = useState<ReturnType<typeof useWhoMay>>()
  useEffect(() => {
    let left = false
    const look = async () => {
      const may = (await chat.roomExtensions.whoMayChange(roomId)).filter(({me}) => !me)
      const trust = await Promise.all(may.map(({id}) => inTime(chat.identities.look(id), SOON_MS).then(identity => identity.trust, () => null)))
      return {verified: may.filter((_, i) => trust[i] === 'verified'), others: may.filter((_, i) => trust[i] !== 'verified')}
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
  const isPossible = who !== null && who.verified.length > 0
  return (
    <div className="asked" role="group" aria-label="Take new versions without asking?">
      <h3>Take new versions of “<Theirs text={name} />” in “<Theirs text={room} />” without asking?</h3>
      {isPossible ? <>
        <p><b>New code then runs before you’ve seen it,</b> on all of your devices, as soon as you open this conversation. It can do everything that you can do in achat: read all of your chats and what you type, pass it on, and write as you. Going back to an older version doesn’t undo what it did.</p>
        <p>That goes for new versions by:</p>
        <People all={who.verified} />
        <p>They may change what this conversation has, and you’ve verified them. Whoever gets into one of their accounts can do the same.</p>
        {who.others.length > 0 && <><p>Versions by these people go on asking, because you haven’t verified them:</p><People all={who.others} /></>}
        <p className="quiet">Everybody else’s ask, too, also of people who may change it only later. achat tells you of each version that came, with what changed and a way back. Turning this extension off ends it.</p>
      </> : who === null ? <p>achat couldn’t find out who may change what this conversation has. Try again later.</p>
        : who.others.length ? <><p>That works only for people whom you’ve verified. You haven’t verified those who may change what this conversation has:</p><People all={who.others} /></>
          : <p>Nobody but you may change what this conversation has.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={onDone}>{isPossible ? 'Not now' : 'Close'}</button>
        {isPossible && <button className="primary" disabled={busy} onClick={() => void allow()}>Take them</button>}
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
  if (!ids) return <div className="choices"><button className="chip" onClick={() => setAsking(true)}>Take new versions without asking…</button></div>
  return (
    <div className="taking">
      <div className="where">
        <span>New versions come without asking, if they’re by:</span>
        <button className="chip" onClick={() => void attempt(async () => own.ofRooms.taking.stop(roomId, extension))}>Ask again</button>
      </div>
      <People all={ids.map(id => ({id, name: names.find(each => each.id === id)?.name ?? 'Somebody who isn’t here now'}))} />
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

/** A version that came without asking: what changed since the one that the person knows, and the way back. */
export const Came = ({roomId, extension, name, source}: About & Omit<Offered, 'version'>) => {
  const {own: {ofRooms: {taking}}} = useExtensions()
  const news = taking.news(roomId, extension)
  const codes = useCodes(news?.before ? [news.before] : [])
  const {busy, error, attempt} = useAttempt()
  if (!news) return null
  const before = news.before && codes?.get(news.before)
  return (
    <div className="asked" role="group" aria-label="A new version came">
      <p><b>This version came without asking, as you wanted.</b> It’s by <Theirs text={news.from?.name ?? ''} /> <small><Theirs text={news.from?.id ?? ''} /></small></p>
      {before && <Changes before={before} now={source} since="the one you had before" />}
      {before && <p className="quiet">If you go back, the version before becomes one of your own, only for this conversation. The one here is off for you then, and nothing new comes.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        {before ? <button className="secondary" disabled={busy} onClick={() => void attempt(() => taking.goBack(roomId, extension, name))}>Back to the one before</button> : <span />}
        <button className="primary" disabled={busy} onClick={() => void attempt(async () => taking.told(roomId, extension, news.hash))}>All right</button>
      </div>
    </div>
  )
}
