import {useEffect} from 'react'
import {useChat, useJump} from '@/app/context'
import {composerModesFacet, messageActionsFacet, messageExtrasFacet} from '@/app/extensionPoints'
import type {Message, TrustIssue} from '@/chat/api'
import './replies.css'

/** For words shown away from their message. The sign can't explain itself here: tapping leads to the original, where it does. */
export const QuoteWarning = ({issue: {level, text}}: {issue: TrustIssue}) => (level === 'sign'
  ? <svg className="quote-sign" viewBox="0 0 16 16" role="img" aria-label={text}><title>{text}</title><path d="M8 1.5 13.5 3.5v4c0 3.4-2.3 6-5.5 7-3.2-1-5.5-3.6-5.5-7v-4z" /></svg>
  : <span className={`trust ${level}`}>{text}</span>)

const QuotedMessage = ({message}: {message: Message}) => {
  const chat = useChat()
  const jump = useJump()
  const quote = message.replyTo
  const id = quote?.id
  useEffect(() => {
    if (id) chat.replies.load(message).catch(() => {}) // It stays “…”, and can still be tapped.
    // Once for each time it's shown, not again whenever something else about the message changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, id])
  if (!quote) return null
  const thread = message.inThread && <small className="quiet">In a thread</small>
  if (quote.state === 'gone') return <p className="quote quiet">{thread} The original message isn’t available</p>
  return (
    <button className="quote" aria-label="Show the original message" onClick={() => jump(message.roomId, quote.id)}>
      {thread}
      <b>{quote.senderName ?? '…'}</b>
      <span>{quote.text || '…'}</span>
      {quote.trustIssue && <QuoteWarning issue={quote.trustIssue} />}
    </button>
  )
}

export const repliesFeature = [
  messageExtrasFacet.of({id: 'quoted-message', place: 'top', Component: QuotedMessage}),
  messageActionsFacet.of({
    id: 'reply', label: 'Reply', swipeIcon: '↩', applies: (message, chat) => chat.replies.canReply(message),
    run: (message, {compose}) => compose({
      id: 'reply', message,
      label: message.mine ? 'Replying to yourself' : `Replying to ${message.senderName}`, quote: message.caption ?? message.body,
      replyTo: message,
    }),
  }),
  composerModesFacet.of({id: 'reply', send: (text, message, chat) => chat.sendText(message.roomId, {...text, replyTo: message})}),
]
