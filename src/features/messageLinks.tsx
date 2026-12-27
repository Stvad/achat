import {actionsFacet, messageExtrasFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {LoadQuotes, QuoteButton} from './replies'

/** The messages of the same room that this one links to. One that can't be shown to this person stays only a link. */
const LinkedMessages = ({message}: {message: Message}) => {
  const {roomId, linked} = message
  if (!linked.length) return null
  return (
    <>
      <LoadQuotes message={message} quotes={linked} />
      {linked.filter(({state}) => state === 'known').map(quote => <QuoteButton key={quote.id} roomId={roomId} quote={quote} label="Show the linked message" />)}
    </>
  )
}

export const messageLinksFeature = [
  actionsFacet.of({
    about: 'message', id: 'copy-link', label: 'Copy link', keys: 'l', after: 'copy-place', applies: ({message}) => message.eventId !== null && message.kind !== 'deleted',
    run: ({message, chat}) => navigator.clipboard.writeText(chat.joining.linkTo(message)),
  }),
  messageExtrasFacet.of({fixed: true, id: 'linked-messages', place: 'bottom', Component: LinkedMessages}),
]
