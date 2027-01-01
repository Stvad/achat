import {useEffect, useState} from 'react'
import {useChat, useChatData, useExtensions} from '@/app/context'
import {Settled, useSettled} from '@/app/settled'
import type {Message} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {useRoomNames} from '../roomNames'
import {PickRoom} from './ForWhom'
import {Theirs} from './Shown'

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
  if (people === undefined) return <p className="quiet">Loading…</p> // or “Allow” would move under a finger
  return (
    <div className="asked" role="group" aria-label="May it reply by itself?">
      <h3>Let “<Theirs text={name} />” reply by itself in “<Theirs text={room} />”?</h3>
      <p>It will reply to new messages there in your name, and you won’t see a reply before it’s sent. Only on this device, while achat is open{isOfRoom && ' and once you’ve opened this chat'}.</p>
      <p>In achat, everyone sees that an extension sent it. Other apps may show it like a message from you. Usually nobody gets a notification.</p>
      <p>Whoever writes there decides what it replies to{isOpen ? <b>, and people may be able to join without an invitation</b> : people !== null && people > FEW && <b>, and that’s {people} people</b>}.</p>
      <p className="quiet">All extensions together send at most ten replies an hour there. This ends when you turn the extension off{isOpen ? ' or when it gets a new version' : ', when it gets a new version, or when people can join without an invitation'}.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={onDone}>Not now</button>
        <button className="primary" disabled={busy} onClick={() => void allow()}>Allow</button>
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
      <span>Replies by itself in <Theirs text={room} />, on this device</span>
      <button className="chip" onClick={() => void attempt(async () => own.answers.stop(id, roomId))}>Stop</button>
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
      {!(only && rooms.length) && <div className="choices"><button className="chip" onClick={() => (only ? ask(only) : setChoosing(true))}>Let it reply by itself…</button></div>}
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
  if (failed) return <small className="by-extension">Sent by a program</small> // which every notice is
  return by !== null && <small className="by-extension">Sent by {mine ? 'your extension' : 'an extension'} “<Theirs text={by} />”</small>
}
