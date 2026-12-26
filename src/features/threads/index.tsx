import {useChat, useChatData, useThreadDrafts} from '@/app/context'
import {formatWhen} from '@/app/dates'
import {messageActionsFacet, messageExtrasFacet, panelsFacet, roomActionsFacet} from '@/app/extensionPoints'
import {panelHref, threadHref} from '@/app/route'
import type {Message} from '@/chat/api'
import {ThreadList} from './ThreadList'
import './threads.css'

/** Under the message that a thread is about. */
const Replies = ({message: {roomId, eventId, thread}}: {message: Message}) => {
  const hasDraft = useThreadDrafts(roomId).has(eventId ?? '')
  const {here} = useChat().threads
  if (eventId === null || here !== null || !(thread || hasDraft)) return null
  const {replies, lastAt, unread, failed} = thread ?? {replies: 0, lastAt: 0, unread: 0, failed: false}
  return (
    <a className="chip thread-replies" href={threadHref(roomId, eventId)}>
      {replies > 0 && <>{replies === 1 ? '1 reply' : `${replies} replies`} <span className="quiet">{formatWhen(lastAt)}</span></>}
      {unread > 0 && <span className="badge">{unread} new</span>}
      {hasDraft && <b>Draft</b>}
      {failed && <span className="error">Not sent</span>} ›
    </a>
  )
}

const LIST = 'threads'

/** In the room's header while something in its threads needs a look, because the message they're about can be far back. */
const News = ({roomId}: {roomId: string}) => {
  const {unread, failed} = useChatData(({threads}) => ({unread: threads.unread(roomId), failed: threads.failed(roomId)}), [roomId])
  const hasDraft = useThreadDrafts(roomId).size > 0
  if (unread === 0 && !failed && !hasDraft) return null
  return (
    <a className="chip" href={panelHref(roomId, LIST)} aria-label={failed ? 'Threads, something wasn’t sent' : unread ? `Threads, ${unread} new` : 'Threads, with a draft'}>
      Threads {failed || unread ? <span className={`badge${failed ? ' not-sent-badge' : ''}`}>{failed ? '!' : unread}</span> : <b>Draft</b>}
    </a>
  )
}

/** Ways into a thread. The shell shows it (`src/app/RoomView.tsx`). */
export const threadsFeature = [
  messageExtrasFacet.of({id: 'thread-replies', place: 'below', Component: Replies}),
  messageActionsFacet.of({
    id: 'reply-in-thread', label: 'Reply in a thread', applies: (message, chat) => chat.threads.here === null && chat.replies.canReply(message),
    run: ({roomId, eventId}) => { location.hash = threadHref(roomId, eventId!) },
  }),
  roomActionsFacet.of({id: 'thread-news', Component: News}),
  panelsFacet.of({id: LIST, title: 'Threads', fromAbout: true, Component: ThreadList}),
]
