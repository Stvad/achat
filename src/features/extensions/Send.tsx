import {useEffect, useState} from 'react'
import {useChatData, useWholeChat} from '@/app/context'
import {RoomPicker} from '@/app/RoomPicker'
import {roomHref} from '@/app/route'
import {dropSecondTap, useSettled} from '@/app/settled'
import {Sheet} from '@/app/Sheet'
import {fitsInOne} from '@/chat/words'
import {messageWith} from '../../../shared/extension'
import {useAttempt} from '../useAttempt'
import {WhoReads} from '../WhoReads'
import {NO_CODE, NO_NAME, Theirs} from './Shown'

const messageFor = (source: string | null): string => {
  if (source === null) throw new Error(NO_CODE)
  const message = messageWith(source)
  if (message === null) throw new Error(NO_NAME)
  if (!fitsInOne(message)) throw new Error('This is too long for one message. You can still offer it to a conversation.')
  return message
}

const Ready = ({roomId, load, onOther, onSent}: {roomId: string; load: () => Promise<string | null>; onOther: () => void; onSent: () => void}) => {
  const chat = useWholeChat()
  const found = useChatData(() => chat.room(roomId), [chat, roomId])
  const room = found?.replaced ? null : found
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
    <>
      <p>Read it first. Code can have private things in it, such as the name or the address of a conversation.</p>
      {!room && <p className="error" role="alert">Nothing can be sent to this conversation any more. Pick another one.</p>}
      {message !== null && room && <figure>
        <figcaption><WhoReads room={room} /></figcaption>
        <pre><Theirs text={message} /></pre>
      </figure>}
      <p className="quiet">It turns nothing on. Whoever gets it can look at the code, and decides for themselves. If you change yours later, they don’t hear of it.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={onOther}>Another conversation</button>
        <button className="primary" disabled={busy || message === null || !room} onClick={event => {
          dropSecondTap(event) // or it would send what waits in the text box there
          void send()
        }}>{busy ? 'One moment…' : 'Send'}</button>
      </div>
    </>
  )
}

/** Hands an extension of one's own to somebody, as a message. */
export const Send = ({name, load, onClose}: {name: string; load: () => Promise<string | null>; onClose: () => void}) => {
  const [roomId, setRoomId] = useState<string | null>(null)
  const settled = useSettled<HTMLDivElement>()
  const title = `Send “${name}” to somebody`
  return (
    <Sheet label={title} wide onClose={onClose}>{close => (
      <div {...settled}>
        {roomId === null ? <div key="where"><h3 className="sheet-heading">{title}</h3><RoomPicker onPick={setRoomId} /></div>
          : <div key="ready" className="send-extension"><Ready roomId={roomId} load={load} onOther={() => setRoomId(null)} onSent={close} /></div>}
      </div>
    )}</Sheet>
  )
}
