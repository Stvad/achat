import {useEffect, useMemo, useState} from 'react'
import {useChat, useChatData, useThreadDrafts, useWholeChat} from '@/app/context'
import {QuoteWarning} from '@/app/QuoteWarning'
import {threadHref} from '@/app/route'
import {useSettled} from '@/app/settled'
import {When} from '@/app/When'
import type {Message, ThreadPage, ThreadSummary} from '@/chat/api'
import {inWords} from '@/chat/words'
import {useAttempt} from '../useAttempt'
import {LastReply, Participants} from './Preview'

type Start = Message & {thread: ThreadSummary}

const ThreadRow = ({start}: {start: Start}) => {
  const {roomId, eventId, senderName, trustIssue, thread} = start
  const isNew = useChatData(chat => chat.threads.unread(roomId, eventId!) > 0, [roomId, eventId])
  const hasDraft = useThreadDrafts(roomId).has(eventId!)
  return (
    <li>
      <a href={threadHref(roomId, eventId!)}>
        <span className="thread-sender">{senderName}{trustIssue && <QuoteWarning issue={trustIssue} />}</span>
        <When at={thread.lastAt} className="quiet" />
        <span className="thread-about">{inWords(start)}</span>
        {thread.last && <LastReply last={thread.last} />}
        <span className="quiet thread-count"><Participants people={thread.people} />{thread.replies === 1 ? '1 reply' : `${thread.replies} replies`}{hasDraft && <b> · Draft</b>}</span>
        {thread.failed ? <span className="unsent-sign">Not sent</span> : isNew && <span className="badge">New</span>}
      </a>
    </li>
  )
}

const UnlistedRow = ({href, name, isNew, draft}: {href: string; name: string; isNew: boolean; draft: string | undefined}) => (
  <li>
    <a href={href}>
      <span className="thread-sender">{name}</span>
      {isNew && <span className="badge">New</span>}
      {draft !== undefined && <span className="thread-about"><b>Draft{draft && ':'}</b> {draft}</span>}
    </a>
  </li>
)

interface Row {threadId: string; at: number; start?: Start}
/** A draft without news has no time. Finite, because the times are subtracted. */
const FIRST = Number.MAX_SAFE_INTEGER

/** So that what the room says is new or half written can always be found in the list. */
const unlistedOf = (threads: readonly Start[], news: readonly {threadId: string; at: number}[], drafts: ReadonlyMap<string, string>): Row[] => {
  const times = new Map([...drafts.keys()].map(threadId => [threadId, FIRST]))
  for (const {threadId, at} of news) times.set(threadId, at)
  for (const {eventId} of threads) times.delete(eventId!)
  return [...times].map(([threadId, at]) => ({threadId, at}))
}

const byId = (threads: readonly Message[]) => threads.map(message => [message.eventId, message] as const)
const isStart = (message: Message): message is Start => message.eventId !== null && message.thread !== null

/** A room's threads, the most recently answered first. */
export const ThreadList = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  /** The focus can come here with the list, and a double Enter would open a thread. */
  const settled = useSettled<HTMLUListElement>()
  const [listed, setListed] = useState<ThreadPage | null>(null)
  const [failed, setFailed] = useState(false)
  /** How many replies were new when the first page was last asked for and came. */
  const [newestFor, setNewestFor] = useState<number | null>(null)
  const {busy, error, attempt} = useAttempt()
  /** What the room has loaded up to the newest is up to date, and has what the server can't know, such as an answer that didn't send. */
  const wholeChat = useWholeChat()
  const loaded = useChatData(() => wholeChat.messages(roomId).filter(isStart), [wholeChat, roomId])
  const unread = useChatData(c => c.threads.unread(roomId), [roomId])
  useEffect(() => {
    let outdated = false
    chat.threads.list(roomId).then(first => {
      if (outdated) return
      setFailed(false)
      setNewestFor(unread)
      setListed(now => ({threads: [...(now?.threads ?? []), ...first.threads], more: now ? now.more : first.more}))
    }, () => !outdated && setFailed(true))
    return () => { outdated = true }
    // Again when something new comes, because it can be in a thread that isn't here yet.
  }, [chat, roomId, unread])
  const showMore = () => attempt(async () => {
    const next = await listed!.more!()
    setListed(now => ({threads: [...now!.threads, ...next.threads], more: next.more}))
  })
  const news = useChatData(c => c.threads.news(roomId), [roomId])
  const threads = useMemo(() => [...new Map([...byId(listed?.threads ?? []), ...byId(loaded)]).values()].filter(isStart), [listed, loaded])
  const drafts = useThreadDrafts(roomId)
  const unlisted = listed ? unlistedOf(threads, news, drafts) : []
  const rows: Row[] = [...unlisted, ...threads.map(start => ({threadId: start.eventId!, at: start.thread.lastAt, start}))].toSorted((a, b) => b.at - a.at)
  const isNews = (threadId: string) => news.some(one => one.threadId === threadId)
  /** Not for a draft alone, because its thread may have no reply yet, and then no page has it. Not while the first page may have
   *  it, nor after a failure: the button tries again. */
  const looksFurther = unlisted.some(({threadId}) => isNews(threadId)) && !!listed?.more && newestFor === unread && !error
  useEffect(() => {
    if (looksFurther && !busy) void showMore()
  })
  return (
    <div className="thread-list">
      {(failed || error) && <p className="error pad" role="alert">Couldn’t load older threads. These are the ones already here.</p>}
      {!threads.length && !unlisted.length && !failed && <p className="quiet pad">{listed ? 'No threads yet. “Reply in a thread” in a message’s menu starts one.' : 'Loading threads…'}</p>}
      <ul {...settled}>
        {rows.map(({threadId, start}) => (start
          ? <ThreadRow key={threadId} start={start} />
          : <UnlistedRow key={threadId} href={threadHref(roomId, threadId)} name={looksFurther && isNews(threadId) ? 'Loading…' : 'Another thread'} isNew={isNews(threadId)} draft={drafts.get(threadId)} />))}
      </ul>
      {listed?.more && <button className="chip" disabled={busy} onClick={() => void showMore()}>{busy ? 'Loading…' : 'Older threads'}</button>}
    </div>
  )
}
