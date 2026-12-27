import {useEffect} from 'react'
import {useChat, useJump} from '@/app/context'
import {actionsFacet, composerModesFacet, messageExtrasFacet} from '@/app/extensionPoints'
import {QuoteWarning} from '@/app/QuoteWarning'
import type {Message} from '@/chat/api'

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
  if (quote.state === 'gone') return <p className="quote quiet">The original message isn’t available</p>
  return (
    <button className="quote" aria-label="Show the original message" onClick={() => void jump(message.roomId, quote.id)}>
      <b>{quote.senderName ?? '…'}</b>
      <span>{quote.text || '…'}</span>
      {quote.trustIssue && <QuoteWarning issue={quote.trustIssue} />}
    </button>
  )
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
