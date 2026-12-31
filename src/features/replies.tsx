import {useEffect, useEffectEvent} from 'react'
import {useChat, useChatData, useJump} from '@/app/context'
import {actionsFacet, composerModesFacet, messageExtrasFacet} from '@/app/extensionPoints'
import {QuoteWarning} from '@/app/QuoteWarning'
import type {Message, Quote} from '@/chat/api'
import {inWords} from '@/chat/words'
import {TinyPicture} from './media/TinyPicture'
import {REPLY_ICON} from './messageIcons'

/** The beginning of a message, shown with another, and its picture if it is one. Leads to it. */
export const QuoteButton = ({roomId, quote, label}: {roomId: string; quote: Quote; label: string}) => {
  const jump = useJump()
  return (
    <button className="quote" aria-label={label} onClick={() => void jump(roomId, quote.id)}>
      <b>{quote.senderName ?? '…'}</b>
      <span>{quote.text || '…'}</span>
      {quote.trustIssue && <QuoteWarning issue={quote.trustIssue} />}
      {quote.picture && <TinyPicture picture={quote.picture} />}
    </button>
  )
}

/** Loads these while they're shown. A component, because most messages have none. */
export const LoadQuotes = ({roomId, quotes}: {roomId: string; quotes: readonly Quote[]}) => {
  const chat = useChat()
  const isLive = useChatData(c => c.live(), [])
  const ids = quotes.map(({id}) => id).join(' ')
  const load = useEffectEvent(() => { chat.replies.load({roomId, replyTo: null, linked: quotes}).catch(() => {}) }) // It stays as it is, and can still be tapped.
  const retry = useEffectEvent(() => { if (quotes.some(({state}) => state === 'unknown')) load() })
  // Once for each time they're shown, not again whenever something else about the message changes.
  useEffect(() => load(), [chat, ids])
  useEffect(() => { if (isLive) retry() }, [isLive])
  return null
}

const QuotedMessage = ({message}: {message: Message}) => {
  const quote = message.replyTo
  if (!quote) return null
  return (
    <>
      <LoadQuotes roomId={message.roomId} quotes={[quote]} />
      {quote.state === 'gone'
        ? <p className="quote quiet">The original message isn’t available</p>
        : <QuoteButton roomId={message.roomId} quote={quote} label="Show the original message" />}
    </>
  )
}

export const repliesFeature = [
  messageExtrasFacet.of({fixed: true, id: 'quoted-message', place: 'top', Component: QuotedMessage}),
  actionsFacet.of({
    about: 'message', id: 'reply', label: 'Reply', keys: 'q', swipeIcon: REPLY_ICON, inBar: REPLY_ICON, applies: ({message, chat}) => chat.replies.canReply(message),
    run: ({message, compose}) => compose({
      id: 'reply', message,
      label: message.mine ? 'Replying to yourself' : `Replying to ${message.senderName}`, quote: inWords(message),
      replyTo: message,
    }),
  }),
  composerModesFacet.of({id: 'reply', send: (text, message, chat) => chat.sendText(message.roomId, {...text, replyTo: message})}),
]
