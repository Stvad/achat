import {useEffect} from 'react'
import {useChat} from '@/app/context'
import {actionsFacet, messageExtrasFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {QuoteButton} from './replies'

/** The messages of the same room that this one links to. One that can't be shown to this person stays only a link. */
const LinkedMessages = ({message}: {message: Message}) => {
  const chat = useChat()
  const {roomId, linked} = message
  const ids = linked.map(({id}) => id).join(' ')
  useEffect(() => {
    if (ids) chat.replies.load(message).catch(() => {}) // It stays a link, which can still be tapped.
    // Once for each time they're shown, not again whenever something else about the message changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, ids])
  return linked.filter(({state}) => state === 'known').map(quote => <QuoteButton key={quote.id} roomId={roomId} quote={quote} label="Show the linked message" />)
}

export const messageLinksFeature = [
  actionsFacet.of({
    about: 'message', id: 'copy-link', label: 'Copy link', keys: 'l', after: 'copy', applies: ({message}) => message.eventId !== null && message.kind !== 'deleted',
    run: ({message, chat}) => navigator.clipboard.writeText(chat.joining.linkTo(message)),
  }),
  messageExtrasFacet.of({fixed: true, id: 'linked-messages', place: 'bottom', Component: LinkedMessages}),
]
