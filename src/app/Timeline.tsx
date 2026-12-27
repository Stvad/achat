import {useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData, useJump, useJumpTarget} from './context'
import {useDrawnPart} from './drawnPart'
import type {TimelineWays} from './extensionPoints'
import type {Jump} from './jumps'
import {rowOf, useKeepPlace, type Scroller} from './keepPlace'
import {MessageList} from './MessageList'
import {roomHref} from './route'
import {LANDING_MS, useOpening} from './opening'
import {Undrawn} from './Undrawn'
import {rowsAt, useSteadyScroll} from './steadyScroll'
import {GO_TO_NEWEST} from './shortcuts/focus'
import {TimelineButtons} from './TimelineButtons'
import {readable, readingFrom} from './seen'
import {useSeen, type SeenTracker} from './useSeen'
import {useWaysBack} from './waysBack'

const RETRY_MS = 5000
const AHEAD_PX = 600

/** Loads another page whenever `marker`, above the first message, comes near the visible part. */
export const useOlderPages = (scroller: RefObject<Element | null>, marker: RefObject<Element | null>, more: boolean, load: () => Promise<void>) => {
  const [pages, setPages] = useState(0)
  const [error, setError] = useState('')
  const latest = useRef(load)
  useEffect(() => { latest.current = load })

  useEffect(() => {
    if (!more || error) return
    let asked = false
    const observer = new IntersectionObserver(async entries => {
      if (!entries.at(-1)!.isIntersecting || asked) return // as in `useNearView`
      asked = true
      try {
        await latest.current()
        setPages(n => n + 1)
      } catch (e) {
        setError((e as Error).message)
      }
    }, {root: scroller.current, rootMargin: `${AHEAD_PX}px 0px`})
    observer.observe(marker.current!)
    return () => observer.disconnect()
    // An observer reports only changes, so each page needs a new one: a page of joins and
    // leaves adds nothing visible and leaves the marker where it was.
  }, [scroller, marker, more, error, pages])

  useEffect(() => {
    if (!error) return
    const retry = () => setError('')
    const timer = setTimeout(retry, RETRY_MS)
    addEventListener('online', retry)
    return () => {
      clearTimeout(timer)
      removeEventListener('online', retry)
    }
  }, [error])
  return {failed: more && !!error, retry: () => setError('')}
}

type Steady = ReturnType<typeof useSteadyScroll>

const READ_PAUSE_MS = 500
const isSent = ({status}: Message) => status === 'sent'

/** Tells the server how far the person has read: everything at the bottom, otherwise the last message
 *  on screen. Not until `ready`: before the view has gone where it should, nothing on it has been read. And not past a mention
 *  of them that they jumped over (`seen`), or no device would tell of it any more. */
const useMarkRead = (roomId: string, scroller: Scroller, {atBottom, away, isLost}: Steady, messages: readonly Message[], {ready, unreadFrom, seen, heldAt, isMarked}: {ready: boolean; unreadFrom: string | null; seen: SeenTracker; heldAt: string | null; isMarked: boolean}) => {
  const chat = useChat()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** When the last message was sent that is known to be read. Null until that's known: then only
   *  reaching the bottom says something, because there may be unread ones above what's on screen. */
  const readTo = useRef<number | null>(null)
  /** The first unread message that was reckoned with there. */
  const begun = useRef<string | null>(null)
  useLayoutEffect(() => { if (isMarked) begun.current = null }, [isMarked]) // it can be the same one again
  const latest = useRef(messages)
  useEffect(() => { latest.current = messages })

  const [failures, setFailures] = useState(0)
  const read = useCallback(() => {
    if (!ready || isLost() || document.visibilityState !== 'visible') return
    const all = latest.current
    const most = readable(all, seen.get())
    const isAllDrawn = chat.messages(roomId).at(-1)?.id === all.at(-1)?.id
    if (atBottom.current && most === all.length && isAllDrawn) { // or it would be told of what nobody has seen
      readTo.current = all.findLast(isSent)?.sentAt ?? null
      return void chat.reading.markRead(roomId).catch(() => setFailures(n => n + 1))
    }
    const firstUnread = unreadFrom === null ? undefined : all.find(({eventId}) => eventId === unreadFrom)
    if (firstUnread && begun.current !== unreadFrom) { // also behind what was read, after somebody marked it as unread
      begun.current = unreadFrom
      readTo.current = firstUnread.sentAt - 1
    }
    readTo.current ??= readingFrom(seen.get())
    const before = readTo.current
    if (before === null) return
    const edge = scroller.current!.getBoundingClientRect().bottom
    const {rows, first: cutOff} = rowsAt(scroller.current!, edge)
    const shown = rows.item(cutOff - 1)?.dataset.id
    const message = all.slice(0, Math.min(most, all.findIndex(({id}) => id === shown) + 1)).findLast(isSent)
    if (!message || message.sentAt <= before) return
    readTo.current = message.sentAt
    chat.reading.markRead(roomId, message).catch(() => {
      readTo.current = before
      setFailures(n => n + 1)
    })
  }, [chat, roomId, scroller, atBottom, isLost, ready, unreadFrom, seen])

  const lastId = messages.at(-1)?.id
  // The count can come after the message, and be what shows that something is still unread.
  const unread = useChatData(c => c.room(roomId)?.unread ?? 0, [roomId])
  useEffect(() => {
    if (!failures) return
    const retry = setTimeout(read, RETRY_MS)
    return () => clearTimeout(retry)
  }, [failures, read])
  useEffect(() => {
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [read, lastId, unread, heldAt]) // a mention that held it can have been deleted
  // At once, because someone may leave as soon as they've reached the end.
  useEffect(() => { if (!away) read() }, [read, away])
  useEffect(() => () => clearTimeout(timer.current), [])
  // What's true when the time is up counts, not what was true before.
  const now = useRef(read)
  useLayoutEffect(() => { now.current = read })
  const readSoon = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => now.current(), READ_PAUSE_MS)
  }, [])
  // Also when it turns out what was read elsewhere, without anybody scrolling.
  useEffect(() => seen.subscribe(readSoon), [seen, readSoon])
  return readSoon
}

const flash = (row: Element) => row.animate({backgroundColor: ['var(--mine)', 'transparent']}, {duration: 1600, easing: 'ease-in'})

/** Goes to the message someone asked to see. */
const useJumping = (roomId: string, scroller: Scroller, messages: readonly Message[], goTo: Steady['goTo'], leaveFor: (row: HTMLElement) => void, drawBackTo: (id: string) => void) => {
  const chat = useChat()
  const {jump, done, ask} = useJumpTarget(roomId)
  const goElsewhere = useJump()
  const [failed, setFailed] = useState<Jump | null>(null)
  const [target, setTarget] = useState<{jump: Jump; id: string} | null>(null)
  // Only once the failure is known here, or the view would count as read for a moment.
  useEffect(() => { if (failed) done(failed) }, [failed, done])
  useEffect(() => () => { if (jump) done(jump) }, [jump, done]) // left before it was found
  useEffect(() => {
    if (!jump) return
    let stale = false
    setFailed(null)
    chat.history.loadBackTo(roomId, jump.eventId).then(id => {
      if (stale) return
      drawBackTo(id)
      setTarget({jump, id})
    }, async () => {
      // The server may have been too slow to say that it's in a thread. By now it's here.
      const threadId = chat.threads.here === null ? await chat.threads.of(roomId, jump.eventId) : null
      if (stale) return
      if (threadId === null) return setFailed(jump)
      done(jump)
      void goElsewhere(roomId, jump.eventId, {replace: true})
    })
    return () => { stale = true }
  }, [chat, roomId, jump, done, goElsewhere, drawBackTo])
  const landing = target?.jump === jump ? target : null
  useLayoutEffect(() => {
    const row = landing && rowOf(scroller, landing.id)
    if (!row) return
    if (landing.jump.fromHere) leaveFor(row)
    else goTo(row, 'middle')
    flash(row)
    done(landing.jump)
  }, [scroller, landing, messages, goTo, leaveFor, done])
  useEffect(() => {
    if (!landing) return
    const timer = setTimeout(() => setFailed(landing.jump), LANDING_MS)
    return () => clearTimeout(timer)
  }, [landing])
  useEffect(() => {
    if (!failed) return
    const timer = setTimeout(() => setFailed(null), RETRY_MS)
    return () => clearTimeout(timer)
  }, [failed])
  /** For one that's loaded. */
  const goToFound = useCallback((eventId: string) => {
    drawBackTo(eventId)
    ask({roomId, eventId})
  }, [roomId, drawBackTo, ask])
  return {jump, failed: failed !== null, goToFound}
}

export const Timeline = ({roomId, covered}: {roomId: string; covered: boolean}) => {
  const chat = useChat()
  const messages = useChatData(c => c.messages(roomId), [roomId])
  const older = useChatData(c => c.history.hasOlder(roomId), [roomId])
  const isCutOff = useChatData(c => c.history.isCutOff(roomId), [roomId])
  const before = useChatData(c => c.replaced.before(roomId), [roomId])
  const scroller = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLLIElement>(null)
  const {part, rest, drawMore, drawBackTo} = useDrawnPart(messages)
  const steady = useSteadyScroll(scroller, part)
  const {away, lost, goTo, goToBottom} = steady
  const pages = useOlderPages(scroller, top, older || rest.length > 0, async () => {
    drawMore()
    if (rest.length === 0) await chat.history.loadOlder(roomId)
  })

  const {canGoBack, leaveFor, goBack, forgetReached} = useWaysBack(steady, part)
  const {jump, failed, goToFound} = useJumping(roomId, scroller, part, goTo, leaveFor, drawBackTo)
  const isMarked = useChatData(c => c.room(roomId)?.markedUnread ?? false, [roomId]) && chat.threads.here === null
  const {showing, unreadFrom, ahead, sure, vouch, doubt, clear: clearLine} = useOpening(roomId, scroller, part, steady, {jumping: jump !== null, failed, isMarked})
  // Again whenever the view is to go there, because the list may have started anew since it was found first.
  useLayoutEffect(() => { if (unreadFrom) drawBackTo(unreadFrom) }, [unreadFrom, ahead, drawBackTo])
  const stay = useKeepPlace(roomId, scroller, part, steady, {drawBackTo, doubt, jumping: jump !== null})
  const settled = showing && !lost
  const ready = settled && sure && !jump && !failed && !covered
  const {tracker: seen, update: lookAgain, heldAt} = useSeen(roomId, scroller, messages, {ready, unreadFrom})
  const readSoon = useMarkRead(roomId, scroller, steady, messages, {ready, unreadFrom, seen, heldAt, isMarked})

  const onScroll = () => {
    steady.onScroll()
    forgetReached()
    lookAgain()
    readSoon()
  }
  // Each says that the person has done something here.
  const goToNewest = useCallback(() => {
    vouch()
    goToBottom()
  }, [vouch, goToBottom])
  const ways: TimelineWays = {
    goToNewest,
    goBack: () => {
      vouch()
      goBack()
    },
    goTo: ({eventId}) => {
      vouch()
      if (eventId !== null && messages.some(known => known.eventId === eventId)) goToFound(eventId)
    },
  }
  useEffect(() => {
    const el = scroller.current!
    el.addEventListener(GO_TO_NEWEST, goToNewest)
    return () => el.removeEventListener(GO_TO_NEWEST, goToNewest)
  }, [goToNewest])

  const last = messages.at(-1)
  const justSent = last?.mine && last.status === 'sending' ? last.id : null
  useLayoutEffect(() => {
    if (!justSent) return
    clearLine()
    stay()
    goToBottom()
  }, [justSent, goToBottom, clearLine, stay])

  return (
    <div className="timeline-frame">
      <div className="timeline" ref={scroller} onScroll={onScroll} onPointerDown={vouch} onWheel={vouch} onKeyDown={vouch} data-opening={settled ? undefined : ''} data-away={(settled && away) || undefined}>
        <ol>
          <li ref={top} className="edge">
            {pages.failed ? <button className="chip" onClick={pages.retry}>Couldn’t load older messages. Retrying…</button> : older || rest.length > 0 ? 'Loading…' : isCutOff ? 'You can’t see how this thread began' : chat.threads.here ? 'Start of the thread' : before ? <a href={roomHref(before)}>Older messages are in the room before this one</a> : 'Start of the conversation'}
          </li>
          <Undrawn messages={useDeferredValue(rest, [])} onFound={goToFound} />
          <MessageList roomId={roomId} messages={part} rest={rest} unreadFrom={unreadFrom} />
        </ol>
      </div>
      {settled && <TimelineButtons roomId={roomId} messages={messages} seen={seen} away={away} canGoBack={canGoBack} ways={ways} />}
      {failed ? <p className="toast" role="status">Couldn’t find that message.</p> : (jump || !settled) && <p className="toast waiting" role="status">Loading messages…</p>}
    </div>
  )
}
