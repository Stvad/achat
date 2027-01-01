import {useEffect, useRef, useState} from 'react'
import {useChatData, useWholeChat} from '@/app/context'
import {hrefNow, roomHref} from '@/app/route'
import {dropSecondTap} from '@/app/settled'
import {fitsInOne, fitsPlain} from '@/chat/words'
import {checkReadable} from '../../../shared/codeFile'
import {messageWith, readClaims} from '../../../shared/extension'
import {useAttempt} from '../useAttempt'
import {WhoReads} from '../WhoReads'
import {InSteps} from './InSteps'
import {Code, NO_CODE, NO_NAME, Theirs} from './Shown'

/** With `source`, that goes as a file beside the words. Otherwise it's in there. */
interface Outgoing {
  words: string
  source?: string
}
const messageFor = (source: string | null): Outgoing => {
  if (source === null) throw new Error(NO_CODE)
  const words = messageWith(source)
  if (words === null) throw new Error(NO_NAME)
  if (fitsPlain(words)) return {words}
  checkReadable(source)
  return {words: `An extension for achat: “${readClaims(source).name!}”`, source}
}

const Ready = ({roomId, load, onOther, onSent}: {roomId: string; load: () => Promise<string | null>; onOther: () => void; onSent: () => void}) => {
  const chat = useWholeChat()
  const found = useChatData(() => chat.room(roomId), [chat, roomId])
  const room = found?.replaced ? null : found
  const [message, setMessage] = useState<Outgoing | null>(null)
  const {busy, error, attempt} = useAttempt()
  // Once: what's shown is what will be sent.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void attempt(async () => setMessage(messageFor(await load()))), [])
  /** That's a no, also while a long one is still being uploaded. */
  const isClosed = useRef(false)
  useEffect(() => {
    isClosed.current = false
    return () => { isClosed.current = true }
  }, [])
  const send = () => attempt(async () => {
    const [{words, source}, from] = [message!, hrefNow()]
    if (source === undefined) await chat.sendText(roomId, {body: words, ...(!fitsInOne(words) && {plain: true as const})})
    else await chat.extensionFiles.send(roomId, {source, words}, () => isClosed.current)
    if (isClosed.current) return
    onSent()
    if (hrefNow() === from) location.hash = roomHref(roomId)
  })
  return (
    <>
      <p>Read it first. Code can have private things in it, such as the name or the address of a conversation.</p>
      {!room && <p className="error" role="alert">Nothing can be sent to this conversation any more. Pick another one.</p>}
      {message !== null && room && <figure>
        <figcaption><span><WhoReads room={room} /></span></figcaption>
        <pre><Theirs text={message.words} /></pre>
      </figure>}
      {message?.source !== undefined && room && <Code source={message.source} title="With this file" />}
      <p className="quiet">It turns nothing on. Whoever gets it can look at the code, and decides for themselves. If you change yours later, they don’t hear of it.</p>
      <div className="sheet-end">
        {error && <p className="error" role="alert">{error}</p>}
        <div className="answers">
          <button className="secondary" disabled={busy && message !== null} onClick={onOther}>Another conversation</button>
          <button className="primary" disabled={busy || message === null || !room} onClick={event => {
            dropSecondTap(event) // or it would send what waits in the text box there
            void send()
          }}>{busy ? 'One moment…' : 'Send'}</button>
        </div>
      </div>
    </>
  )
}

/** Hands an extension of one's own to somebody, as a message. */
export const Send = ({name, load, onClose}: {name: string; load: () => Promise<string | null>; onClose: () => void}) => (
  <InSteps title={`Send “${name}” to somebody`} onClose={onClose}>{(roomId, onOther, close) => <Ready roomId={roomId} load={load} onOther={onOther} onSent={close} />}</InSteps>
)
