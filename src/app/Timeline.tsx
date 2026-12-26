import {useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData, useDraft, useJumpTarget} from './context'
import type {Jump} from './jumps'
import {MessageList} from './MessageList'
import {rowsAt, useSteadyScroll, type Place} from './steadyScroll'

const RETRY_MS = 5000
const AHEAD_PX = 600

/** Loads another page whenever `marker`, above the first message, comes near the visible part. */
const useOlderPages = (scroller: RefObject<Element | null>, marker: RefObject<Element | null>, more: boolean, load: () => Promise<void>) => {
  const [pages, setPages] = useState(0)
  const [error, setError] = useState('')
  const latest = useRef(load)
  useEffect(() => { latest.current = load })

  useEffect(() => {
    if (!more || error) return
    let asked = false
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting || asked) return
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
  return {failed: !!error, retry: () => setError('')}
}

/** How long someone may look at an empty screen. */
const PATIENCE_MS = 4000
/** For a message to be drawn, once it's loaded. */
const LANDING_MS = 1000

type Scroller = RefObject<HTMLElement | null>
type Steady = ReturnType<typeof useSteadyScroll>

const rowOf = (scroller: Scroller, id: string) => scroller.current!.querySelector(`[data-id="${CSS.escape(id)}"]`)

/**
 * Finds the first unread message once, when the room opens, and goes there. `showing` is false until
 * that's settled. `sure` is false after giving up on that, or on a lost place (`doubt`): what's on
 * screen then may have unread messages above it, so nothing counts as read until the person does
 * something there (`vouch`). `jumping` skips all that, unless the message can't be found.
 */
const useOpening = (roomId: string, scroller: Scroller, messages: readonly Message[], goTo: Steady['goTo'], {jumping, failed}: {jumping: boolean; failed: boolean}) => {
  const chat = useChat()
  const [line, setLine] = useState<{opened: boolean; unreadFrom: string | null; sure: boolean}>({opened: jumping, unreadFrom: null, sure: true})
  useEffect(() => {
    if (line.opened) return
    let settled = false
    const settle = (unreadFrom: string | null, sure: boolean) => {
      if (settled) return
      settled = true
      setLine({opened: true, unreadFrom, sure})
    }
    const timer = setTimeout(() => settle(null, false), PATIENCE_MS)
    chat.reading.firstUnread(roomId).then(id => settle(id, true), () => settle(null, false))
    return () => {
      settled = true
      clearTimeout(timer)
    }
  }, [chat, roomId, line.opened])
  const [forJump, setForJump] = useState(jumping)
  useEffect(() => {
    if (!forJump || jumping) return
    setForJump(false)
    if (failed) setLine({opened: false, unreadFrom: null, sure: true})
  }, [forJump, jumping, failed])
  const {opened, unreadFrom, sure} = line
  const [landed, setLanded] = useState(false)
  const showing = opened && (landed || !unreadFrom)
  useLayoutEffect(() => {
    const row = unreadFrom && !landed && scroller.current!.querySelector('.unread-line')
    if (!row) return
    goTo(row, 'top')
    setLanded(true)
  }, [scroller, unreadFrom, landed, messages, goTo])
  useEffect(() => {
    if (showing || !opened) return
    const timer = setTimeout(() => setLanded(true), LANDING_MS) // It was deleted just then.
    return () => clearTimeout(timer)
  }, [showing, opened])
  return {
    showing, unreadFrom, sure,
    doubt: useCallback(() => setLine({opened: true, unreadFrom: null, sure: false}), []),
    vouch: useCallback(() => setLine(now => (now.sure ? now : {...now, sure: true})), []),
    clear: useCallback(() => setLine({opened: true, unreadFrom: null, sure: true}), []),
  }
}

/** Goes back to where someone was reading after the list started over with the newest messages, as it
 *  does when too much was missed while offline. */
const useKeepPlace = (roomId: string, scroller: Scroller, messages: readonly Message[], {lost, goTo, letGo}: Steady, doubt: () => void) => {
  const chat = useChat()
  const [found, setFound] = useState<{lost: Place; id: string} | null>(null)
  useEffect(() => {
    if (!lost) return
    let stale = false
    const giveUp = () => {
      if (stale) return
      doubt()
      letGo()
    }
    chat.history.loadBackTo(roomId, lost.eventId).then(id => !stale && setFound({lost, id}), giveUp)
    const timer = setTimeout(giveUp, PATIENCE_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [chat, roomId, lost, letGo, doubt])
  useLayoutEffect(() => {
    const row = lost && found?.lost === lost && rowOf(scroller, found.id)
    if (row) goTo(row, lost.top)
  }, [scroller, lost, found, messages, goTo])
}

const READ_PAUSE_MS = 500

/** Tells the server how far the person has read: everything at the bottom, otherwise the last message
 *  on screen. Not until `ready`: before the view has gone where it should, nothing on it has been read. */
const useMarkRead = (roomId: string, scroller: Scroller, {atBottom, isLost}: Steady, messages: readonly Message[], {ready, unreadFrom}: {ready: boolean; unreadFrom: string | null}) => {
  const chat = useChat()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** When the last message was sent that is known to be read. Null until that's known: then only
   *  reaching the bottom says something, because there may be unread ones above what's on screen. */
  const readTo = useRef<number | null>(null)
  const latest = useRef(messages)
  useEffect(() => { latest.current = messages })

  const [failures, setFailures] = useState(0)
  const read = useCallback(() => {
    if (!ready || isLost() || document.visibilityState !== 'visible') return
    const all = latest.current
    if (atBottom.current) {
      readTo.current = all.at(-1)?.sentAt ?? null
      return void chat.reading.markRead(roomId).catch(() => setFailures(n => n + 1))
    }
    const firstUnread = unreadFrom === null ? undefined : all.find(({eventId}) => eventId === unreadFrom)
    if (firstUnread) readTo.current ??= firstUnread.sentAt - 1
    const before = readTo.current
    if (before === null) return
    const edge = scroller.current!.getBoundingClientRect().bottom
    const {rows, first: cutOff} = rowsAt(scroller.current!, edge)
    const shown = rows.item(cutOff - 1)?.dataset.id
    // The server keeps reading in a thread apart, so in the room a message in one says nothing.
    const message = all.slice(0, all.findIndex(({id}) => id === shown) + 1).findLast(({status, threadId}) => status === 'sent' && threadId === chat.threads.here)
    if (!message || message.sentAt <= before) return
    readTo.current = message.sentAt
    chat.reading.markRead(roomId, message).catch(() => { readTo.current = before })
  }, [chat, roomId, scroller, atBottom, isLost, ready, unreadFrom])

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
  }, [read, lastId, unread])
  useEffect(() => () => clearTimeout(timer.current), [])
  // What's true when the time is up counts, not what was true before.
  const now = useRef(read)
  useLayoutEffect(() => { now.current = read })
  const readSoon = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => now.current(), READ_PAUSE_MS)
  }, [])
  return {read, readSoon}
}

const flash = (row: Element) => row.animate({backgroundColor: ['var(--mine)', 'transparent']}, {duration: 1600, easing: 'ease-in'})

/** Goes to the message someone asked to see. */
const useJumping = (roomId: string, scroller: Scroller, messages: readonly Message[], goTo: Steady['goTo']) => {
  const chat = useChat()
  const {jump, done} = useJumpTarget(roomId)
  const [failed, setFailed] = useState<Jump | null>(null)
  const [target, setTarget] = useState<{jump: Jump; id: string} | null>(null)
  // Only once the failure is known here, or the view would count as read for a moment.
  useEffect(() => { if (failed) done(failed) }, [failed, done])
  useEffect(() => () => { if (jump) done(jump) }, [jump, done]) // left before it was found
  useEffect(() => {
    if (!jump) return
    let stale = false
    setFailed(null)
    chat.history.loadBackTo(roomId, jump.eventId).then(id => !stale && setTarget({jump, id}), () => !stale && setFailed(jump))
    return () => { stale = true }
  }, [chat, roomId, jump])
  const landing = target?.jump === jump ? target : null
  useLayoutEffect(() => {
    const row = landing && rowOf(scroller, landing.id)
    if (!row) return
    goTo(row, 'middle')
    flash(row)
    done(landing.jump)
  }, [scroller, landing, messages, goTo, done])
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
  return {jump, failed: failed !== null}
}

export const Timeline = ({roomId, covered}: {roomId: string; covered: boolean}) => {
  const chat = useChat()
  const messages = useChatData(c => c.messages(roomId), [roomId])
  const older = useChatData(c => c.history.hasOlder(roomId), [roomId])
  const scroller = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLLIElement>(null)
  const steady = useSteadyScroll(scroller, messages)
  const {atBottom, lost, remember, goTo, goToBottom} = steady
  const pages = useOlderPages(scroller, top, older, () => chat.history.loadOlder(roomId))

  /** Someone scrolled up, so there's a way back to the newest message. */
  const [away, setAway] = useState(false)
  const {jump, failed} = useJumping(roomId, scroller, messages, goTo)
  const {showing, unreadFrom, sure, vouch, doubt, clear: clearLine} = useOpening(roomId, scroller, messages, goTo, {jumping: jump !== null, failed})
  useKeepPlace(roomId, scroller, messages, steady, doubt)
  const settled = showing && !lost
  const {read, readSoon} = useMarkRead(roomId, scroller, steady, messages, {ready: settled && sure && !jump && !failed && !covered, unreadFrom})

  const onScroll = () => {
    remember()
    setAway(!atBottom.current)
    // At once, because someone may leave as soon as they've reached the end.
    if (away && atBottom.current) read()
    else readSoon()
  }
  const showNewest = () => {
    vouch()
    goToBottom()
  }

  const last = messages.at(-1)
  const justSent = last?.mine && last.status === 'sending' ? last.id : null
  const sentInto = last?.threadId ?? null
  const {mode} = useDraft(roomId)
  /** The thread that something was last answered in from here. */
  const answeredIn = useRef<string | null>(null)
  useEffect(() => {
    if (covered) answeredIn.current = null
    else if (mode?.replyTo) answeredIn.current = mode.replyTo.threadId
  }, [covered, mode])
  useLayoutEffect(() => {
    // The room also shows what's written in a thread's own view. That mustn't move the room, or count as reading it.
    if (!justSent || (sentInto !== chat.threads.here && sentInto !== answeredIn.current)) return
    clearLine()
    goToBottom()
  }, [chat, justSent, sentInto, goToBottom, clearLine])

  return (
    <div className="timeline-frame">
      <div className="timeline" ref={scroller} onScroll={onScroll} onPointerDown={vouch} onWheel={vouch} onKeyDown={vouch} data-opening={settled ? undefined : ''}>
        <ol>
          <li ref={top} className="edge">
            {pages.failed ? <button className="chip" onClick={pages.retry}>Couldn’t load older messages. Retrying…</button> : older ? 'Loading…' : chat.threads.here ? 'Start of the thread' : 'Start of the conversation'}
          </li>
          <MessageList messages={messages} unreadFrom={unreadFrom} />
        </ol>
      </div>
      {failed ? <p className="toast" role="status">Couldn’t find that message.</p> : (jump || !settled) && <p className="toast waiting" role="status">Loading messages…</p>}
      {settled && away && <button className="to-newest" aria-label="Go to the newest message" onClick={showNewest}>↓</button>}
    </div>
  )
}
