import {useEffect, useState} from 'react'
import {useChatData, useWholeChat} from '@/app/context'
import {RoomPicker} from '@/app/RoomPicker'
import {roomHref} from '@/app/route'
import {Sheet} from '@/app/Sheet'
import {messageWith} from '../../../shared/extension'
import {useAttempt} from '../useAttempt'
import {whoReads} from '../whoReads'
import {NO_NAME, Theirs} from './Shown'

/** A message may have 64 KB. In there it is twice, once as HTML, where some characters take up to six, and encrypting makes it a third
 *  longer. */
const MOST_BYTES = 15_000

const messageFor = (source: string | null): string => {
  if (source === null) throw new Error('Its code hasn’t arrived on this device yet.')
  const message = messageWith(source)
  if (message === null) throw new Error(NO_NAME)
  const {length} = new TextEncoder().encode(message)
  if (length > MOST_BYTES) throw new Error(`This is too long for a message: ${Math.ceil(length / 1000)} KB, and ${MOST_BYTES / 1000} KB is the most. You can still offer it to a conversation.`)
  return message
}

const Ready = ({roomId, load, onOther, onSent}: {roomId: string; load: () => Promise<string | null>; onOther: () => void; onSent: () => void}) => {
  const chat = useWholeChat()
  const room = useChatData(() => chat.room(roomId), [chat, roomId])
  const [message, setMessage] = useState<string | null>(null)
  const {busy, error, attempt} = useAttempt()
  // Once: what's shown is what will be sent.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void attempt(async () => setMessage(messageFor(await load()))), [])
  const send = () => attempt(async () => {
    await chat.sendText(roomId, {body: message!})
    onSent()
    location.hash = roomHref(roomId)
  })
  return (
    <div className="send-extension">
      <p>Read it first. Code can have private things in it, such as the name or the address of a conversation.</p>
      {message !== null && room && <figure>
        <figcaption>{whoReads(room)}</figcaption>
        <pre><Theirs text={message} /></pre>
      </figure>}
      <p className="quiet">It turns nothing on. Whoever gets it can look at the code, and decides for themselves. If you change yours later, they don’t hear of it.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={onOther}>Another conversation</button>
        <button className="primary" disabled={busy || message === null || !room} onClick={() => void send()}>{busy ? 'One moment…' : 'Send'}</button>
      </div>
    </div>
  )
}

/** Hands an extension of one's own to somebody, as a message. */
export const Send = ({name, load, onClose}: {name: string; load: () => Promise<string | null>; onClose: () => void}) => {
  const [roomId, setRoomId] = useState<string | null>(null)
  return (
    <Sheet label={`Send “${name}” to somebody`} wide onClose={onClose}>{close => (roomId === null
      ? <RoomPicker onPick={setRoomId} /> : <Ready key={roomId} roomId={roomId} load={load} onOther={() => setRoomId(null)} onSent={close} />)}</Sheet>
  )
}
