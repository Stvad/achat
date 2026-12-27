import {useEffect, useMemo, useState} from 'react'
import {useChat, useChatData, useThreadDrafts, useWholeChat} from '@/app/context'
import {threadHref} from '@/app/route'
import {When} from '@/app/When'
import type {Message, ThreadPage, ThreadSummary} from '@/chat/api'
import {QuoteWarning} from '../replies'
import {useAttempt} from '../useAttempt'
import {LastReply, Participants} from './Preview'
import {wordsOf} from './words'

type Start = Message & {thread: ThreadSummary}

const ThreadRow = ({start}: {start: Start}) => {
  const {roomId, eventId, senderName, attachment, trustIssue, thread} = start
  const isNew = useChatData(chat => chat.threads.unread(roomId, eventId!) > 0, [roomId, eventId])
  const hasDraft = useThreadDrafts(roomId).has(eventId!)
  return (
    <li>
      <a href={threadHref(roomId, eventId!)}>
        <span className="thread-sender">{senderName}{trustIssue && <QuoteWarning issue={trustIssue} />}</span>
        <When at={thread.lastAt} className="quiet" />
        <span className="thread-about">{wordsOf({...start, voice: attachment?.voice})}</span>
        {thread.last && <LastReply last={thread.last} />}
        <span className="quiet thread-count"><Participants people={thread.people} />{thread.replies === 1 ? '1 reply' : `${thread.replies} replies`}{hasDraft && <b> · Draft</b>}</span>
        {thread.failed ? <span className="error">Not sent</span> : isNew && <span className="badge">New</span>}
      </a>
    </li>
  )
}

const byId = (threads: readonly Message[]) => threads.map(message => [message.eventId, message] as const)
const isStart = (message: Message): message is Start => message.eventId !== null && message.thread !== null

/** A room's threads, the most recently answered first. */
export const ThreadList = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const [listed, setListed] = useState<ThreadPage | null>(null)
  const [failed, setFailed] = useState(false)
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
  const threads = useMemo(() => [...new Map([...byId(listed?.threads ?? []), ...byId(loaded)]).values()].filter(isStart)
    .toSorted((a, b) => b.thread.lastAt - a.thread.lastAt), [listed, loaded])
  const drafts = useThreadDrafts(roomId)
  /** So that what the room says is new or half written can always be found here. */
  const unlisted = listed ? [...new Set([...news.map(({threadId}) => threadId), ...drafts.keys()])].filter(threadId => !threads.some(({eventId}) => eventId === threadId)) : []
  return (
    <div className="thread-list">
      {failed && <p className="error pad" role="alert">Couldn’t load older threads. These are the ones already here.</p>}
      {error && <p className="error pad" role="alert">{error}</p>}
      {!threads.length && !unlisted.length && !failed && <p className="quiet pad">{listed ? 'No threads yet. “Reply in a thread” in a message’s menu starts one.' : 'Loading threads…'}</p>}
      <ul>
        {unlisted.map(threadId => (
          <li key={threadId}>
            <a href={threadHref(roomId, threadId)}>
              <span className="thread-sender">Another thread</span>
              {news.some(one => one.threadId === threadId) && <span className="badge">New</span>}
              {drafts.has(threadId) && <span className="thread-about"><b>Draft{drafts.get(threadId) && ':'}</b> {drafts.get(threadId)}</span>}
            </a>
          </li>
        ))}
        {threads.map(start => <ThreadRow key={start.eventId} start={start} />)}
      </ul>
      {listed?.more && <button className="chip" disabled={busy} onClick={() => void showMore()}>{busy ? 'Loading…' : 'Older threads'}</button>}
    </div>
  )
}
