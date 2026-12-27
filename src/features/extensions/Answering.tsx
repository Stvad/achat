import {useEffect, useState} from 'react'
import {useChat, useChatData, useExtensions} from '@/app/context'
import {RoomPicker} from '@/app/RoomPicker'
import {Sheet} from '@/app/Sheet'
import type {Message} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {Theirs} from './Shown'

/** With more, not everyone there is someone you know well. */
const FEW = 5

const useName = (roomId: string) => useChatData(chat => chat.room(roomId)?.name ?? 'a conversation you’re not in any more', [roomId])

/** Everything that the person says yes to. */
const Question = ({id, name, hash, roomId, isOfRoom, onDone}: {id: string; name: string; hash: string; roomId: string; isOfRoom: boolean; onDone: () => void}) => {
  const chat = useChat()
  const {own} = useExtensions()
  const room = useName(roomId)
  const isOpen = useChatData(c => c.answers.isOpenToAll(roomId), [roomId])
  /** Null until it's known, and if it can't be. */
  const [people, setPeople] = useState<number | null>(null)
  useEffect(() => {
    let left = false
    chat.people.inRoom(roomId).then(all => left || setPeople(all.length), error => console.warn('Who is in the room isn’t known', error))
    return () => { left = true }
  }, [chat, roomId])
  const {busy, error, attempt} = useAttempt()
  const allow = () => attempt(async () => {
    own.answers.allow(id, roomId, {hash, name})
    onDone()
  })
  return (
    <div className="asked" role="group" aria-label="May it answer by itself?">
      <h3>Let “<Theirs text={name} />” answer by itself in “<Theirs text={room} />”?</h3>
      <p>It can then answer new messages there in your name, and you don’t see an answer before it’s sent. It does so while achat is open on this device{isOfRoom && ', once you’ve opened this conversation'}.</p>
      <p>In achat, everyone sees that an extension sent it. In other apps it may look like a message of your own.</p>
      {isOpen ? <p className="error">Anyone can join this conversation. So strangers can write things there to get an answer that you wouldn’t give.</p>
        : people === null ? <p>Whoever writes there decides what it answers to.</p>
          : people > FEW && <p className="error">{people} people are in this conversation. Any of them can write something to get an answer that you wouldn’t give.</p>}
      <p className="quiet">It answers a message once at most, never one that a program sent, and all extensions together send at most ten answers an hour in a conversation. Only this device does it. Turning the extension off ends it, and so does a new version.</p>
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
  const room = useName(roomId)
  const {error, attempt} = useAttempt()
  return (
    <li className="where">
      <span>Answers by itself in <Theirs text={room} />, on this device</span>
      <button className="chip" onClick={() => void attempt(async () => own.answers.stop(id, roomId))}>Don’t let it</button>
      {error && <p className="error" role="alert">{error}</p>}
    </li>
  )
}

/** Where one may answer by itself. `only` is its conversation, for one of a conversation. */
export const Answering = ({id, name, only = null}: {id: string; name: string; only?: string | null}) => {
  const {own} = useExtensions()
  const [asked, setAsked] = useState<{roomId: string; hash: string} | null>(null)
  const [choosing, setChoosing] = useState(false)
  const rooms = own.answers.rooms(id)
  const ask = (roomId: string) => setAsked({roomId, hash: own.whole().find(each => each.id === id)?.hash ?? ''})
  if (!own.answers.isPossible(id) && !rooms.length) return null
  if (asked) return <Question id={id} name={name} isOfRoom={only !== null} {...asked} onDone={() => setAsked(null)} />
  return (
    <>
      {rooms.length > 0 && <ul className="in-rooms">{rooms.map(roomId => <Allowed key={roomId} id={id} roomId={roomId} />)}</ul>}
      {!(only && rooms.length) && <div className="choices"><button className="chip" onClick={() => (only ? ask(only) : setChoosing(true))}>Let it answer by itself…</button></div>}
      {choosing && <Sheet label="In which conversation?" wide onClose={() => setChoosing(false)}>{close => (
        <RoomPicker onPick={roomId => {
          close()
          ask(roomId)
        }} />
      )}</Sheet>}
    </>
  )
}

/** On a message that an extension sent by itself. `fixed`, or an extension could hide it. */
export const SentBy = ({message}: {message: Message}) => {
  const chat = useChat()
  const {kind, roomId, eventId, mine} = message
  const [by, setBy] = useState<string | null>(null)
  useEffect(() => {
    let left = false
    chat.answers.sentBy({kind, roomId, eventId}).then(name => left || setBy(name), error => console.warn('Who sent a notice isn’t known', error))
    return () => { left = true }
  }, [chat, kind, roomId, eventId])
  return by !== null && <small className="quiet by-extension">Sent by {mine ? 'your extension' : 'an extension'} “<Theirs text={by} />”</small>
}
