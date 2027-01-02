import {useEffect, useState} from 'react'
import {useChatData, useWholeChat} from '@/app/context'
import {hrefNow, roomHref} from '@/app/route'
import {dropSecondTap} from '@/app/settled'
import type {ExtensionPicture} from '@/chat/api'
import {fitsInOne, fitsPlain} from '@/chat/words'
import {checkSize} from '../../../shared/codeFile'
import {messageWith, readClaims} from '../../../shared/extension'
import {useAttempt} from '../useAttempt'
import {WhoReads} from '../WhoReads'
import {InSteps} from './InSteps'
import {Pictures, SendPictures, useLeftOut} from './Pictures'
import {CHECK_FIRST, Code, NO_CODE, NO_NAME, Theirs} from './Shown'
import {Progress, useTransfer} from './transfer'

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
  checkSize(source)
  return {words: `An extension for achat: “${readClaims(source).name!}”`, source}
}

const Ready = ({roomId, pictures, load, onOther, onSent}: {roomId: string; pictures: readonly ExtensionPicture[]; load: () => Promise<string | null>; onOther: () => void; onSent: () => void}) => {
  const chat = useWholeChat()
  const found = useChatData(() => chat.room(roomId), [chat, roomId])
  const room = found?.replaced ? null : found
  const [message, setMessage] = useState<Outgoing | null>(null)
  const {busy, error, attempt} = useAttempt()
  // Once: what's shown is what will be sent.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void attempt(async () => setMessage(messageFor(await load()))), [])
  const transfer = useTransfer()
  const leftOut = useLeftOut()
  const [sendsPictures, setSendsPictures] = useState(true)
  const send = () => attempt(async () => {
    const [{words, source}, from] = [message!, hrefNow()]
    await leftOut(async onLeftOut => {
      const copies = sendsPictures && pictures.length ? await transfer.follow(following => chat.extensionPictures.copy(pictures, roomId, {...following, onLeftOut})) : []
      if (source === undefined && copies.length) await chat.extensionPictures.send(roomId, words, copies, {onLeftOut})
      else if (source === undefined) await chat.sendText(roomId, {body: words, ...(!fitsInOne(words) && {plain: true as const})})
      else await transfer.follow(following => chat.extensionFiles.send(roomId, {source, words, ...(copies.length && {pictures: copies})}, {...following, onLeftOut}))
    })
    onSent()
    if (hrefNow() === from) location.hash = roomHref(roomId)
  })
  return (
    <>
      <p>{CHECK_FIRST}</p>
      {!room && <p className="error" role="alert">Nothing can be sent to this chat any more. Choose another one.</p>}
      {message !== null && room && <figure>
        <figcaption><span><WhoReads room={room} /></span></figcaption>
        <pre><Theirs text={message.words} /></pre>
      </figure>}
      {message?.source !== undefined && room && <Code source={message.source} title="The file that goes along" />}
      {pictures.length > 0 && <><Pictures pictures={pictures} /><SendPictures isOn={sendsPictures} disabled={busy} onChange={setSendsPictures} /></>}
      <p className="quiet">This turns nothing on for anybody. Whoever gets it can look at it and decide. If you change yours later, they aren’t told.</p>
      <div className="sheet-end">
        {error && <p className="error" role="alert">{error}</p>}
        <Progress transfer={transfer} />
        <div className="answers">
          <button className="secondary" disabled={busy && message !== null} onClick={onOther}>Another chat</button>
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
export const Send = ({name, pictures, to, load, onClose}: {name: string; to?: string; pictures: readonly ExtensionPicture[]; load: () => Promise<string | null>; onClose: () => void}) => (
  <InSteps title={`Send a copy of “${name}”`} to={to} onClose={onClose}>{(roomId, onOther, close) => <Ready roomId={roomId} pictures={pictures} load={load} onOther={onOther} onSent={close} />}</InSteps>
)
