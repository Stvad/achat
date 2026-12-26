import {useEffect} from 'react'
import {useChat, useJump} from '@/app/context'
import {messageActionsFacet, messageExtrasFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import './replies.css'

const QuotedMessage = ({message}: {message: Message}) => {
  const chat = useChat()
  const jump = useJump()
  const quote = message.replyTo
  const unknown = quote?.state === 'unknown'
  useEffect(() => {
    if (unknown) chat.replies.load(message).catch(() => {}) // It stays “…”, and can still be tapped.
    // Once for each time it's shown, not again whenever something else about the message changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, unknown])
  if (!quote) return null
  const thread = message.inThread && <small className="quiet">In a thread</small>
  if (quote.state === 'gone') return <p className="quote quiet">{thread} The original message isn’t available</p>
  return (
    <button className="quote" aria-label="Show the original message" onClick={() => jump(message.roomId, quote.id)}>
      {thread}
      <b>{quote.senderName ?? '…'}</b>
      <span>{quote.text || '…'}</span>
      {/* The small sign is true of all history on a new device, and the original has it. */}
      {quote.trustIssue && quote.trustIssue.level !== 'sign' && <span className={`trust ${quote.trustIssue.level}`}>{quote.trustIssue.text}</span>}
    </button>
  )
}

export const repliesFeature = [
  messageExtrasFacet.of({id: 'quoted-message', place: 'top', Component: QuotedMessage}),
  messageActionsFacet.of({
    id: 'reply', label: 'Reply', onSwipe: true, applies: (message, chat) => chat.replies.canReply(message),
    run: (message, {chat, compose}) => compose({
      label: message.mine ? 'Replying to yourself' : `Replying to ${message.senderName}`, quote: message.caption ?? message.body,
      send: text => chat.sendText(message.roomId, text, {replyTo: message}),
    }),
  }),
]
