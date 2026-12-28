import {useEffect, useState} from 'react'
import {useChatData, useWholeChat} from '@/app/context'
import {panelHref} from '@/app/route'
import {dropSecondTap} from '@/app/settled'
import {plainName} from '@/app/TrustSign'
import {useAttempt} from '../useAttempt'
import {WhoReads} from '../WhoReads'
import {InSteps} from './InSteps'
import {lookIn, offer, type There} from './offering'
import {Code, NO_CODE, PANEL, Theirs} from './Shown'

const Ready = ({roomId, name, load, onOther, onSent}: {roomId: string; name: string; load: () => Promise<string | null>; onOther: () => void; onSent: () => void}) => {
  const chat = useWholeChat()
  const room = useChatData(() => chat.room(roomId), [chat, roomId])
  const [found, setFound] = useState<{source: string; there: There} | null>(null)
  const {busy, error, attempt} = useAttempt()
  const about = {id: roomId, name: room ? plainName(room.name) : ''}
  const look = () => attempt(async () => {
    const source = await load()
    if (source === null) throw new Error(NO_CODE)
    setFound({source, there: await lookIn(chat, about, {name, source})})
  })
  // Once: what's said is what will be done.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void look(), [])
  const send = () => attempt(async () => {
    await offer(chat, about, {name, source: found!.source}, found!.there)
    onSent()
    location.hash = panelHref(roomId, PANEL)
  })
  const {before, isAnother, unread} = found?.there ?? {before: null, isAnother: false, unread: 0}
  return (
    <>
      {!found && !error && <p className="quiet" role="status">Looking at what this conversation has…</p>}
      {found && room && <>
        <p>{before ? <><b>It takes the place of the one with this name that’s there</b>{before.by !== null && <>, by <Theirs text={before.by} /></>}. Whoever turned that on is asked again.</>
          : 'Everyone there can look at it and turn it on for themselves.'}</p>
        {isAnother && <p>This conversation has several with this name already. Yours is added as another one.</p>}
        {unread > 0 && <p>{unread === 1 ? 'One extension' : `${unread} extensions`} of this conversation couldn’t be read. If one of those has this name, there will be two.</p>}
        <p>Read it first. Code can have private things in it, such as the name or the address of a conversation.</p>
        <p><WhoReads room={room} /></p>
        <Code source={found.source} />
      </>}
      <div className="sheet-end">
        {error && <p className="error" role="alert">{error}</p>}
        <div className="answers">
          <button className="secondary" onClick={onOther}>Another conversation</button>
          <button className="primary" disabled={busy || !found || !room} onClick={event => {
            dropSecondTap(event)
            void send()
          }}>{busy && found ? 'One moment…' : 'Offer it'}</button>
        </div>
      </div>
    </>
  )
}

/** Puts an extension of one's own into a conversation, where each person decides about it. */
export const Offer = ({name, load, onClose}: {name: string; load: () => Promise<string | null>; onClose: () => void}) => (
  <InSteps title="Offer it to a conversation" onClose={onClose}>{(roomId, onOther, close) => <Ready roomId={roomId} name={name} load={load} onOther={onOther} onSent={close} />}</InSteps>
)
