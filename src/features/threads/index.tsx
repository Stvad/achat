import type {MouseEvent} from 'react'
import {useAction, usePlaceIn} from '@/app/actions'
import {useChat, useChatData, useSheets, useThreadDrafts} from '@/app/context'
import {actionsFacet, messageExtrasFacet, panelsFacet, roomActionsFacet, threadActionsFacet, type Place} from '@/app/extensionPoints'
import {leaveSide, leaveThreadFor} from '@/app/leave'
import {panelHref, routeNow, THREADS, threadHref, useRoute, type Route} from '@/app/route'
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
        {failed && <span className="unsent-sign">Not sent</span>}
      </span>
      {last && <LastReply last={last} />}
    </a>
  )
}

const MOST = 99
const PENCIL = <svg viewBox="0 0 16 16"><path d="M3 13l.7-3L10.5 3.2a1.4 1.4 0 0 1 2 0l.3.3a1.4 1.4 0 0 1 0 2L6 12.3z" /></svg>

const TOGGLE = 'threads'

/** What shows beside the room, or over it: the list of threads, one of them, or neither. */
const shownIn = ({threadId, isThreadInstead, panel}: Route): 'list' | 'thread' | null => (panel === THREADS ? 'list' : isThreadInstead || (panel === null && threadId !== null) ? 'thread' : null)

/** From a thread to the list, and from there to the conversation. Otherwise it opens the list, or the thread if
 *  only one has something new, because the message it's about can be far back. */
const toggle = ({roomId, chat: {threads}, open}: Place<'openRoom'>) => {
  const route = routeNow()
  const shown = route.roomId === roomId ? shownIn(route) : null // an extension can run it late
  if (shown === 'list') return leaveSide()
  if (shown === 'thread') return leaveThreadFor(THREADS)
  const [first, ...others] = threads.news(roomId)
  const isOne = first && !others.length && !threads.failed(roomId)
  open(isOne ? threadHref(roomId, first.threadId) : panelHref(roomId, THREADS))
}

/** The press of a button that runs `toggle`. Null if there should be none. */
const usePress = (roomId: string) => {
  const run = useAction('openRoom', TOGGLE, usePlaceIn(roomId))
  const sheets = useSheets()
  return run && ((event: MouseEvent) => {
    dropSecondTap(event) // or it would undo what the first one did
    void run().catch(sheets.failed)
  })
}

const ALL = 'All threads'

/** In an open thread's header. The stylesheet shows the arrow where the thread is beside the room, and the words where it covers
 *  that: there, an arrow that closes the thread is in the same place. */
const ToList = ({roomId}: {roomId: string}) => {
  const press = usePress(roomId)
  return press && (
    <button className="to-threads" aria-label={ALL} title={ALL} onClick={press}>
      <span className="arrow">‹</span>
      <span className="words">{ALL}</span>
    </button>
  )
}

/** In the room's header, always in the same place. */
const Threads = ({roomId}: {roomId: string}) => {
  const press = usePress(roomId)
  const unread = useChatData(({threads}) => threads.unread(roomId), [roomId])
  const mayBeFewer = useChatData(({threads}) => threads.mayBeFewer(roomId), [roomId])
  const failed = useChatData(({threads}) => threads.failed(roomId), [roomId])
  const hasDraft = useThreadDrafts(roomId).size > 0
  const shown = shownIn(useRoute())
  if (!press) return null
  const [sign, said, look = ''] = failed ? ['!', 'something wasn’t sent', 'not-sent-badge']
    : unread && mayBeFewer ? ['', 'new', 'dot']
    : unread ? [unread > MOST ? `${MOST}+` : unread, `${unread} new`]
    : hasDraft ? [PENCIL, 'with a draft', 'draft-badge']
    : []
  const label = [shown === 'list' ? 'Close threads' : shown === 'thread' ? ALL : 'Threads', said].filter(Boolean).join(', ')
  return (
    <button className="icon-button threads-button" aria-label={label} title={label} data-open={shown !== null || undefined} onClick={press}>
      <svg viewBox="0 0 24 24" aria-hidden><path d={THREAD_ICON.path} /></svg>
      {said && <span className={`badge ${look}`}>{sign}</span>}
    </button>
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
  threadActionsFacet.of({id: 'all-threads', Component: ToList}),
  actionsFacet.of({
    about: 'openRoom', id: TOGGLE, label: 'Open the threads of the conversation, or close their list', group: 'Getting around', keys: 'Mod+Shift+T',
    applies: ({roomId, chat}) => !chat.room(roomId)?.invited, // nothing in there can be read yet
    run: toggle,
  }),
  panelsFacet.of({fixed: true, id: THREADS, title: 'Threads', fromAbout: true, beside: true, Component: ThreadList}),
]
