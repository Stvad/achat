import {useEffect, useState} from 'react'
import {useCarefulJump} from '@/app/carefulJump'
import {useChat, useChatData} from '@/app/context'
import {QuoteWarning} from '@/app/QuoteWarning'
import {settle, useSettled} from '@/app/settled'
import type {Quote} from '@/chat/api'
import {LoadQuotes} from '../replies'
import {useAttempt} from '../useAttempt'
import {useNearView} from '../useNearView'

const Pinned = ({roomId, quote, mayChange}: {roomId: string; quote: Quote; mayChange: boolean}) => {
  const chat = useChat()
  const goTo = useCarefulJump(roomId)
  const [isTooFar, setIsTooFar] = useState(false)
  const [row, isNear] = useNearView<HTMLLIElement>()
  const {busy, error, attempt} = useAttempt()
  const {id, state, senderName, text, trustIssue} = quote
  // Its words can take more lines, and that moves the other buttons.
  useEffect(() => settle(row.current!.parentElement!), [row, state, text, isTooFar])
  return (
    <li ref={row}>
      {isNear && <LoadQuotes roomId={roomId} quotes={[quote]} />}
      {state === 'gone' ? <p className="quiet">This message isn’t available</p> : (
        <button className="pinned-message" onClick={async () => setIsTooFar(!await goTo(id))}>
          <b>{senderName ?? '…'}{trustIssue && <QuoteWarning issue={trustIssue} />}</b>
          <span>{text || '…'}</span>
        </button>
      )}
      {mayChange && <button className="chip" disabled={busy} onClick={() => void attempt(() => chat.pins.unpin({roomId, eventId: id}))}>Unpin</button>}
      {isTooFar && <p className="quiet" role="status">You haven’t read everything before this message. Going there would mark it as read.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </li>
  )
}

/** All that's pinned in a room, the newest pin first. */
export const PinnedMessages = ({roomId}: {roomId: string}) => {
  const pins = useChatData(c => c.pins.list(roomId), [roomId])
  const mayChange = useChatData(c => c.pins.mayChange(roomId), [roomId])
  const settled = useSettled<HTMLUListElement>()
  if (!pins) return <p className="quiet pad">Loading…</p>
  if (!pins.length) return <p className="quiet pad">Nothing is pinned here.{mayChange && ' “Pin for everyone” in a message’s menu keeps it in sight for everyone in this conversation.'}</p>
  return <ul className="pinned-messages" {...settled}>{pins.map(quote => <Pinned key={quote.id} roomId={roomId} quote={quote} mayChange={mayChange} />)}</ul>
}
