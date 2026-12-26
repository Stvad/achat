import {useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData, useJump, useJumpTarget} from './context'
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
  return {failed: !!error, retry: () => setError('')}
}

/** How long someone may look at an empty screen. */
const PATIENCE_MS = 4000
/** For a message to be drawn, once it's loaded. */
const LANDING_MS = 1000

type Scroller = RefObject<HTMLElement | null>
type Steady = ReturnType<typeof useSteadyScroll>

const rowOf = (scroller: Scroller, id: string) => scroller.current!.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)

interface Opening {
  opened: boolean
  /** Goes on after giving up on waiting for it. */
  searching: boolean
  unreadFrom: string | null
  sure: boolean
  /** Whether the view has gone to the line, or needn't. */
  landed: boolean
}
const SEARCHING: Opening = {opened: false, searching: true, unreadFrom: null, sure: true, landed: false}
const OPENED: Opening = {...SEARCHING, opened: true, searching: false}

/**
 * Finds the first unread message once, when the room opens, and goes there. `showing` is false until
 * that's settled. `sure` is false after giving up on that, or on a lost place (`doubt`): what's on
 * screen then may have unread messages above it, so nothing counts as read until the person does
 * something there (`vouch`). Found later, the message is only marked for someone who has, and gone to
 * otherwise. `jumping` skips all that, unless the message can't be found.
 */
const useOpening = (roomId: string, scroller: Scroller, messages: readonly Message[], goTo: Steady['goTo'], {jumping, failed}: {jumping: boolean; failed: boolean}) => {
  const chat = useChat()
  const [line, setLine] = useState(jumping ? OPENED : SEARCHING)
  const {opened, searching, unreadFrom, sure, landed} = line
  useEffect(() => {
    if (!searching) return
    let stale = false
    const settle = (change: (now: Opening) => Opening) => { if (!stale) setLine(change) }
    const timer = setTimeout(() => settle(now => ({...now, opened: true, sure: false})), PATIENCE_MS)
    chat.reading.firstUnread(roomId).then(
      id => settle(now => ({...OPENED, unreadFrom: id, landed: now.opened && now.sure})),
      () => settle(now => ({...OPENED, sure: now.opened && now.sure})),
    ).finally(() => clearTimeout(timer))
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [chat, roomId, searching])
  const [forJump, setForJump] = useState(jumping)
  useEffect(() => {
    if (!forJump || jumping) return
    setForJump(false)
    if (failed) setLine(SEARCHING)
  }, [forJump, jumping, failed])
  const showing = opened && (landed || !unreadFrom)
  useLayoutEffect(() => {
    const row = unreadFrom && !landed && scroller.current!.querySelector<HTMLElement>('.unread-line')
    if (!row) return
    goTo(row, 'top')
    setLine(now => ({...now, landed: true}))
  }, [scroller, unreadFrom, landed, messages, goTo])
  useEffect(() => {
    if (showing || !opened) return
    const timer = setTimeout(() => setLine(now => ({...now, landed: true})), LANDING_MS) // It was deleted just then.
    return () => clearTimeout(timer)
  }, [showing, opened])
  return {
    showing, unreadFrom, sure,
    doubt: useCallback(() => setLine({...OPENED, sure: false}), []),
    vouch: useCallback(() => setLine(now => (now.sure ? now : {...now, sure: true})), []),
    clear: useCallback(() => setLine(OPENED), []),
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
const useMarkRead = (roomId: string, scroller: Scroller, {atBottom, away, isLost}: Steady, messages: readonly Message[], {ready, unreadFrom}: {ready: boolean; unreadFrom: string | null}) => {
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
    const message = all.slice(0, all.findIndex(({id}) => id === shown) + 1).findLast(({status}) => status === 'sent')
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
  return readSoon
}

const flash = (row: Element) => row.animate({backgroundColor: ['var(--mine)', 'transparent']}, {duration: 1600, easing: 'ease-in'})

/** Goes to the message someone asked to see. */
const useJumping = (roomId: string, scroller: Scroller, messages: readonly Message[], goTo: Steady['goTo']) => {
  const chat = useChat()
  const {jump, done} = useJumpTarget(roomId)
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
    chat.history.loadBackTo(roomId, jump.eventId).then(id => !stale && setTarget({jump, id}), async () => {
      // The server may have been too slow to say that it's in a thread. By now it's here.
      const threadId = chat.threads.here === null ? await chat.threads.of(roomId, jump.eventId) : null
      if (stale) return
      if (threadId === null) return setFailed(jump)
      done(jump)
      void goElsewhere(roomId, jump.eventId, {replace: true})
    })
    return () => { stale = true }
  }, [chat, roomId, jump, done, goElsewhere])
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
  const {away, lost, goTo, goToBottom} = steady
  const pages = useOlderPages(scroller, top, older, () => chat.history.loadOlder(roomId))

  const {jump, failed} = useJumping(roomId, scroller, messages, goTo)
  const {showing, unreadFrom, sure, vouch, doubt, clear: clearLine} = useOpening(roomId, scroller, messages, goTo, {jumping: jump !== null, failed})
  useKeepPlace(roomId, scroller, messages, steady, doubt)
  const settled = showing && !lost
  const readSoon = useMarkRead(roomId, scroller, steady, messages, {ready: settled && sure && !jump && !failed && !covered, unreadFrom})

  const onScroll = () => {
    steady.onScroll()
    readSoon()
  }
  const showNewest = () => {
    vouch()
    goToBottom()
  }

  const last = messages.at(-1)
  const justSent = last?.mine && last.status === 'sending' ? last.id : null
  useLayoutEffect(() => {
    if (!justSent) return
    clearLine()
    goToBottom()
  }, [justSent, goToBottom, clearLine])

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
