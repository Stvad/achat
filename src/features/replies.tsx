import {useEffect} from 'react'
import {useChat, useJump} from '@/app/context'
import {actionsFacet, composerModesFacet, messageExtrasFacet} from '@/app/extensionPoints'
import type {Message, Quote, TrustIssue} from '@/chat/api'
import './replies.css'

/** For words shown away from their message. The sign can't explain itself here: tapping leads to the original, where it does. */
export const QuoteWarning = ({issue: {level, text}}: {issue: TrustIssue}) => (level === 'sign'
  ? <svg className="quote-sign" viewBox="0 0 16 16" role="img" aria-label={text}><title>{text}</title><circle cx="8" cy="8" r="6.2" /><path d="M8 7.2v3.6M8 5v.1" /></svg>
  : <span className={`trust ${level}`}>{text}</span>)

/** The beginning of a message, shown with another. Leads to it. */
export const QuoteButton = ({roomId, quote, label}: {roomId: string; quote: Quote; label: string}) => {
  const jump = useJump()
  return (
    <button className="quote" aria-label={label} onClick={() => void jump(roomId, quote.id)}>
      <b>{quote.senderName ?? '…'}</b>
      <span>{quote.text || '…'}</span>
      {quote.trustIssue && <QuoteWarning issue={quote.trustIssue} />}
    </button>
  )
}

/** Loads these of a message's quotes while it's shown. */
export const useQuotes = (message: Message, quotes: readonly Quote[]) => {
  const chat = useChat()
  const ids = quotes.map(({id}) => id).join(' ')
  useEffect(() => {
    if (ids) chat.replies.load(message).catch(() => {}) // It stays as it is, and can still be tapped.
    // Once for each time they're shown, not again whenever something else about the message changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, ids])
}

const QuotedMessage = ({message}: {message: Message}) => {
  const quote = message.replyTo
  useQuotes(message, quote ? [quote] : [])
  if (!quote) return null
  if (quote.state === 'gone') return <p className="quote quiet">The original message isn’t available</p>
  return <QuoteButton roomId={message.roomId} quote={quote} label="Show the original message" />
}

export const repliesFeature = [
  messageExtrasFacet.of({fixed: true, id: 'quoted-message', place: 'top', Component: QuotedMessage}),
  actionsFacet.of({
    about: 'message', id: 'reply', label: 'Reply', keys: 'q', swipeIcon: '↩', applies: ({message, chat}) => chat.replies.canReply(message),
    run: ({message, compose}) => compose({
      id: 'reply', message,
      label: message.mine ? 'Replying to yourself' : `Replying to ${message.senderName}`, quote: message.caption ?? message.body,
      replyTo: message,
    }),
  }),
  composerModesFacet.of({id: 'reply', send: (text, message, chat) => chat.sendText(message.roomId, {...text, replyTo: message})}),
]
