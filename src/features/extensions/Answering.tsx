import {useEffect, useState} from 'react'
import {useChat, useChatData, useExtensions} from '@/app/context'
import {Settled, useSettled} from '@/app/settled'
import type {Message} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {useRoomNames} from '../roomNames'
import {PickRoom} from './ForWhom'
import {Theirs} from './Shown'
import * as texts from './texts'

/** With more, not everyone there is someone you know well. */
const FEW = 5

/** Everything that the person says yes to. */
const Question = ({id, name, hash, roomId, isOfRoom, onDone}: {id: string; name: string; hash: string; roomId: string; isOfRoom: boolean; onDone: () => void}) => {
  const chat = useChat()
  const {own} = useExtensions()
  const room = useRoomNames().nameOf(roomId)
  const isOpen = useChatData(c => c.roomSettings.isOpenToAll(roomId) !== false, [roomId])
  /** Undefined until it's known, null if it can't be. */
  const [people, setPeople] = useState<number | null | undefined>()
  useEffect(() => {
    let left = false
    chat.people.inRoom(roomId).then(all => left || setPeople(all.length), error => {
      console.warn('Who is in the room isn’t known', error)
      if (!left) setPeople(null)
    })
    return () => { left = true }
  }, [chat, roomId])
  const {busy, error, attempt} = useAttempt()
  const allow = () => attempt(async () => {
    own.answers.allow(id, roomId, {hash, name, isOpen})
    onDone()
  })
  if (people === undefined) return <p className="quiet">{texts.loading}</p> // or “Allow” would move under a finger
  return (
    <div className="asked" role="group" aria-label={texts.askReplies}>
      <h3><Theirs text={texts.askRepliesIn(name, room)} /></h3>
      <p>{texts.repliesUnseen(isOfRoom)}</p>
      <p>{texts.repliesAreMarked}</p>
      <p>{texts.writersDecide}{isOpen ? <b>{texts.anyoneMayJoin}</b> : people !== null && people > FEW && <b>{texts.manyPeople(people)}</b>}.</p>
      <p className="quiet">{texts.repliesEnd(isOpen)}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={onDone}>{texts.notNow}</button>
        <button className="primary" disabled={busy} onClick={() => void allow()}>{texts.allow}</button>
      </div>
    </div>
  )
}

const Allowed = ({id, roomId}: {id: string; roomId: string}) => {
  const {own} = useExtensions()
  const room = useRoomNames().nameOf(roomId)
  const {error, attempt} = useAttempt()
  return (
    <li className="where">
      <span><Theirs text={texts.repliesIn(room)} /></span>
      <button className="chip" onClick={() => void attempt(async () => own.answers.stop(id, roomId))}>{texts.stop}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </li>
  )
}

/** Where one may answer by itself. `only` is the conversation it works in, if it's just one. `isOfRoom`: that one carries it. */
export const Answering = ({id, name, only = null, isOfRoom = false}: {id: string; name: string; only?: string | null; isOfRoom?: boolean}) => {
  const {own} = useExtensions()
  const [asked, setAsked] = useState<{roomId: string; hash: string} | null>(null)
  const [choosing, setChoosing] = useState(false)
  const list = useSettled<HTMLUListElement>()
  const rooms = useChatData(() => own.answers.rooms(id), [own, id, own.whole()])
  const ask = (roomId: string) => setAsked({roomId, hash: own.whole().find(each => each.id === id)?.hash ?? ''})
  if (!own.answers.isPossible(id) && !rooms.length) return null
  if (asked) return <Settled><Question id={id} name={name} isOfRoom={isOfRoom} {...asked} onDone={() => setAsked(null)} /></Settled>
  return (
    <>
      {rooms.length > 0 && <ul className="in-rooms" {...list}>{rooms.map(roomId => <Allowed key={roomId} id={id} roomId={roomId} />)}</ul>}
      {!(only && rooms.length) && <div className="choices"><button className="chip" onClick={() => (only ? ask(only) : setChoosing(true))}>{texts.letItReply}</button></div>}
      {choosing && <PickRoom onPick={ask} onClose={() => setChoosing(false)} />}
    </>
  )
}

/** On a message that an extension sent by itself. `fixed`, or an extension could hide it. */
export const SentBy = ({message}: {message: Message}) => {
  const chat = useChat()
  const {kind, roomId, eventId, mine} = message
  const [by, setBy] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let left = false
    chat.answers.sentBy({kind, roomId, eventId}).then(name => left || setBy(name), error => {
      console.warn('Who sent a notice isn’t known', error)
      if (!left) setFailed(true)
    })
    return () => { left = true }
  }, [chat, kind, roomId, eventId])
  if (failed) return <small className="by-extension">{texts.sentByProgram}</small> // which every notice is
  return by !== null && <small className="by-extension"><Theirs text={mine ? texts.sentByYours(by) : texts.sentByExtension(by)} /></small>
}
