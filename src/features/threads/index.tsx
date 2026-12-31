import {useChat, useChatData, useThreadDrafts} from '@/app/context'
import {actionsFacet, messageExtrasFacet, panelsFacet, roomActionsFacet} from '@/app/extensionPoints'
import {panelHref, threadHref, useRoute} from '@/app/route'
import {dropSecondTap} from '@/app/settled'
import {goTo} from '@/app/shortcuts'
import {When} from '@/app/When'
import type {Message, ThreadSummary} from '@/chat/api'
import {THREAD_ICON} from '../messageIcons'
import {LastReply, Participants} from './Preview'
import {ThreadList} from './ThreadList'
import './threads.css'

const NOTHING: ThreadSummary = {replies: 0, lastAt: 0, unread: 0, mayBeFewer: false, failed: false, people: [], last: null}

/** Under the message that a thread is about. */
const Replies = ({message: {roomId, eventId, thread}}: {message: Message}) => {
  const hasDraft = useThreadDrafts(roomId).has(eventId ?? '')
  const {here} = useChat().threads
  if (eventId === null || here !== null || !(thread || hasDraft)) return null
  const {replies, lastAt, unread, mayBeFewer, failed, people, last} = thread ?? NOTHING
  return (
    <a className="thread-replies" href={threadHref(roomId, eventId)}>
      <span className="thread-count">
        <Participants people={people} />
        {replies > 0 && <><b>{replies === 1 ? '1 reply' : `${replies} replies`}</b> <When at={lastAt} className="quiet" /></>}
        {unread > 0 && <span className="badge">{mayBeFewer ? 'New' : `${unread} new`}</span>}
        {hasDraft && <b>Draft</b>}
        {failed && <span className="error">Not sent</span>}
      </span>
      {last && <LastReply last={last} />}
    </a>
  )
}

const LIST = 'threads'

const MOST = 99
const PENCIL = <svg viewBox="0 0 16 16"><path d="M3 13l.7-3L10.5 3.2a1.4 1.4 0 0 1 2 0l.3.3a1.4 1.4 0 0 1 0 2L6 12.3z" /></svg>

/** In the room's header, always in the same place, because the messages that threads are about can be far back.
 *  Leads to the thread if only one has something new. If that's open already, scrolled up maybe, it leads to all of them. */
const Threads = ({roomId}: {roomId: string}) => {
  const isInvited = useChatData(chat => !!chat.room(roomId)?.invited, [roomId])
  const unread = useChatData(({threads}) => threads.unread(roomId), [roomId])
  const mayBeFewer = useChatData(({threads}) => threads.mayBeFewer(roomId), [roomId])
  const failed = useChatData(({threads}) => threads.failed(roomId), [roomId])
  const only = useChatData(({threads}) => {
    const [first, ...others] = threads.news(roomId)
    return first && !others.length ? first.threadId : null
  }, [roomId])
  const {threadId: open} = useRoute()
  const hasDraft = useThreadDrafts(roomId).size > 0
  if (isInvited) return null // nothing in there can be read yet
  const isOne = only !== null && only !== open && !failed
  const [sign, said, look = ''] = failed ? ['!', 'something wasn’t sent', 'not-sent-badge']
    : unread && mayBeFewer ? ['', 'new', 'dot']
    : unread ? [unread > MOST ? `${MOST}+` : unread, `${unread} new`]
    : hasDraft ? [PENCIL, 'with a draft', 'draft-badge']
    : []
  const label = [isOne ? 'Thread' : 'Threads', said].filter(Boolean).join(', ')
  return (
    <a className="icon-button threads-link" href={isOne ? threadHref(roomId, only) : panelHref(roomId, LIST)} aria-label={label} title={label}
      onClick={isOne ? dropSecondTap : undefined /* or it would go on to the list, where this leads once the thread is open */}>
      <svg viewBox="0 0 24 24" aria-hidden><path d={THREAD_ICON.path} /></svg>
      {said && <span className={`badge ${look}`}>{sign}</span>}
    </a>
  )
}

/** Ways into a thread. The shell shows it (`src/app/RoomView.tsx`). */
export const threadsFeature = [
  messageExtrasFacet.of({fixed: true, id: 'thread-replies', place: 'below', Component: Replies}),
  actionsFacet.of({
    about: 'message', id: 'reply-in-thread', after: 'reply', label: 'Reply in a thread', keys: ['t', 'ArrowRight'], inBar: THREAD_ICON, applies: ({message, chat}) => chat.threads.here === null && chat.replies.canReply(message),
    run: ({message: {roomId, eventId}}) => goTo(threadHref(roomId, eventId!)),
  }),
  roomActionsFacet.of({id: 'thread-news', Component: Threads}),
  actionsFacet.of({
    about: 'openRoom', id: 'threads', label: 'Threads of the conversation', group: 'Getting around', keys: 'Mod+Shift+T',
    run: ({roomId, open}) => open(panelHref(roomId, LIST)),
  }),
  panelsFacet.of({fixed: true, id: LIST, title: 'Threads', fromAbout: true, beside: true, Component: ThreadList}),
]
