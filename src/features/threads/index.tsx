import {useChat} from '@/app/context'
import {messageActionsFacet, messageExtrasFacet} from '@/app/extensionPoints'
import {threadHref} from '@/app/route'
import type {Message} from '@/chat/api'
import './threads.css'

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

/** Ways into a thread. The shell shows it (`src/app/RoomView.tsx`). */
export const threadsFeature = [
  messageExtrasFacet.of({id: 'in-thread', place: 'top', Component: InThread}),
  messageExtrasFacet.of({id: 'thread-replies', place: 'below', Component: Replies}),
  messageActionsFacet.of({
    id: 'reply-in-thread', label: 'Reply in a thread', applies: (message, chat) => chat.threads.here === null && chat.replies.canReply(message),
    run: ({roomId, threadId, eventId}) => { location.hash = threadHref(roomId, threadId ?? eventId!) },
  }),
]
