import {useChat} from '@/app/context'
import {ThreadConversation} from '@/app/Conversation'
import {messageActionsFacet, messageExtrasFacet, panelsFacet} from '@/app/extensionPoints'
import {panelHref} from '@/app/route'
import type {Message} from '@/chat/api'
import './threads.css'

const threadHref = (roomId: string, threadId: string) => panelHref(roomId, 'thread', threadId)

/** On a message in a thread, where the room shows it among all the others. */
const InThread = ({message: {roomId, threadId}}: {message: Message}) => {
  const {here} = useChat().threads
  return here === null && threadId !== null && <a className="in-thread" href={threadHref(roomId, threadId)}>In a thread ›</a>
}

/** Under the message that a thread is about. */
const Replies = ({message: {roomId, eventId, threadReplies}}: {message: Message}) => {
  const {here} = useChat().threads
  if (here !== null || eventId === null || threadReplies === 0) return null
  return <a className="chip" href={threadHref(roomId, eventId)}>{threadReplies === 1 ? '1 reply' : `${threadReplies} replies`} in a thread ›</a>
}

const Thread = ({roomId, argument}: {roomId: string; argument: string | null}) =>
  argument === null ? <p className="quiet pad">This link doesn’t say which thread.</p>
    : <div className="thread"><ThreadConversation roomId={roomId} threadId={argument} /></div>

export const threadsFeature = [
  messageExtrasFacet.of({id: 'in-thread', place: 'top', Component: InThread}),
  messageExtrasFacet.of({id: 'thread-replies', place: 'below', Component: Replies}),
  messageActionsFacet.of({
    id: 'reply-in-thread', label: 'Reply in a thread', applies: (message, chat) => chat.threads.here === null && chat.replies.canReply(message),
    run: ({roomId, threadId, eventId}) => { location.hash = threadHref(roomId, threadId ?? eventId!) },
  }),
  panelsFacet.of({id: 'thread', title: 'Thread', hasTextBox: true, Component: Thread}),
]
