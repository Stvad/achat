import {useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData, useJumpTarget} from './context'
import {MessageList} from './MessageList'
import {rowsAt, useSteadyScroll} from './steadyScroll'

const RETRY_MS = 5000
const AHEAD_PX = 600

/** Loads another page whenever `marker`, at one end of the list, comes near the visible part. */
const useMorePages = (scroller: RefObject<Element | null>, marker: RefObject<Element | null>, more: boolean, load: () => Promise<void>) => {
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

const OPENING_MS = 4000
/** For the first unread message to be drawn, once it's known. */
const LANDING_MS = 1000

type Scroller = RefObject<HTMLElement | null>
type GoTo = ReturnType<typeof useSteadyScroll>['goTo']

/** Finds the first unread message once, when the room opens, and goes there. `showing` is false until that's settled. */
const useOpening = (roomId: string, scroller: Scroller, messages: readonly Message[], goTo: GoTo, skip: boolean) => {
  const chat = useChat()
  const [line, setLine] = useState<{opened: boolean; unreadFrom: string | null}>({opened: skip, unreadFrom: null})
  useEffect(() => {
    if (line.opened) return
    let settled = false
    const settle = (unreadFrom: string | null) => {
      if (settled) return
      settled = true
      setLine({opened: true, unreadFrom})
    }
    const giveUp = () => {
      if (!settled) chat.history.showNewest(roomId)
      settle(null)
    }
    const timer = setTimeout(giveUp, OPENING_MS)
    chat.reading.goToFirstUnread(roomId).then(settle, giveUp)
    return () => {
      settled = true
      clearTimeout(timer)
    }
  }, [chat, roomId, line.opened])
  const {opened, unreadFrom} = line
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
  return {showing, unreadFrom, clear: useCallback(() => setLine({opened: true, unreadFrom: null}), [])}
}

const READ_PAUSE_MS = 500

/** Tells the server how far the person has read: everything at the bottom, otherwise the last message
 *  on screen. Not until `ready`: before the view has gone where it should, nothing on it has been read. */
const useMarkRead = (roomId: string, scroller: RefObject<HTMLElement | null>, atBottom: RefObject<boolean>, messages: readonly Message[], {ready, unreadFrom}: {ready: boolean; unreadFrom: string | null}) => {
  const chat = useChat()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** The last message known to be read while there are unread ones below. */
  const furthest = useRef<string | null>(null)
  const latest = useRef(messages)
  useEffect(() => { latest.current = messages })

  const [failures, setFailures] = useState(0)
  const read = useCallback(() => {
    if (!ready || document.visibilityState !== 'visible') return
    if (atBottom.current) return void chat.reading.markRead(roomId).catch(() => setFailures(n => n + 1))
    if (!unreadFrom) return
    const edge = scroller.current!.getBoundingClientRect().bottom
    const {rows, first} = rowsAt(scroller.current!, edge)
    const shown = rows.item(first - 1)?.dataset.id
    const indexOf = (id: string | null | undefined) => latest.current.findIndex(message => message.id === id)
    const index = indexOf(shown)
    if (index < indexOf(unreadFrom) || index <= indexOf(furthest.current)) return
    const message = latest.current.slice(0, index + 1).findLast(({status}) => status === 'sent')
    if (!message) return
    furthest.current = message.id
    chat.reading.markRead(roomId, message).catch(() => { furthest.current = null })
  }, [chat, roomId, scroller, atBottom, ready, unreadFrom])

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
  const readSoon = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(read, READ_PAUSE_MS)
  }, [read])
  return {read, readSoon}
}

const flash = (row: Element) => row.animate({backgroundColor: ['var(--mine)', 'transparent']}, {duration: 1600, easing: 'ease-in'})

/** Goes to the message someone asked to see. */
const useJumping = (roomId: string, scroller: Scroller, messages: readonly Message[], goTo: GoTo) => {
  const chat = useChat()
  const {jump, done} = useJumpTarget(roomId)
  const [jumpError, setJumpError] = useState('')
  const [destination, setDestination] = useState<string | null>(null)
  useEffect(() => {
    if (!jump) return
    let stale = false
    setJumpError('')
    chat.history.showAround(roomId, jump.eventId).then(id => !stale && setDestination(id), () => {
      if (stale) return
      setJumpError('Couldn’t find that message.')
      done(jump)
    })
    return () => { stale = true }
  }, [chat, roomId, jump, done])
  useLayoutEffect(() => {
    const row = destination && scroller.current!.querySelector(`[data-id="${CSS.escape(destination)}"]`)
    if (!row) return
    goTo(row, 'middle')
    flash(row)
    setDestination(null)
    if (jump) done(jump)
  }, [scroller, destination, messages, goTo, jump, done])
  useEffect(() => {
    if (!jumpError) return
    const timer = setTimeout(() => setJumpError(''), RETRY_MS)
    return () => clearTimeout(timer)
  }, [jumpError])
  return {jump, error: jumpError}
}

export const Timeline = ({roomId, covered}: {roomId: string; covered: boolean}) => {
  const chat = useChat()
  const messages = useChatData(c => c.messages(roomId), [roomId])
  const older = useChatData(c => c.history.hasOlder(roomId), [roomId])
  const newer = useChatData(c => c.history.hasNewer(roomId), [roomId])
  const scroller = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLLIElement>(null)
  const bottom = useRef<HTMLLIElement>(null)
  const {atBottom, remember, goTo, goToBottom} = useSteadyScroll(scroller, messages, !newer)
  const olderPages = useMorePages(scroller, top, older, () => chat.history.loadOlder(roomId))
  const newerPages = useMorePages(scroller, bottom, newer, () => chat.history.loadNewer(roomId))

  /** Someone scrolled up, so there's a way back to the newest message. */
  const [away, setAway] = useState(false)
  const {jump, error: jumpError} = useJumping(roomId, scroller, messages, goTo)
  const {showing, unreadFrom, clear: clearLine} = useOpening(roomId, scroller, messages, goTo, jump !== null)
  const {read, readSoon} = useMarkRead(roomId, scroller, atBottom, messages, {ready: showing && !jump && !covered, unreadFrom})
  useEffect(() => () => chat.history.showNewest(roomId), [chat, roomId])

  const onScroll = () => {
    remember()
    setAway(!atBottom.current)
    // At once, because someone may leave as soon as they've reached the end.
    if (away && atBottom.current) read()
    else readSoon()
    // From here on it follows the newest messages, which can start over without the older part.
    if (showing && atBottom.current && !jump) chat.history.showNewest(roomId)
  }
  const headingDown = useRef(false)
  const showNewest = () => {
    headingDown.current = newer
    chat.history.showNewest(roomId)
    goToBottom()
  }
  useLayoutEffect(() => {
    if (newer || !headingDown.current) return
    headingDown.current = false
    goToBottom()
  }, [newer, goToBottom])

  const last = messages.at(-1)
  const justSent = last?.mine && last.status === 'sending' ? last.id : null
  useLayoutEffect(() => {
    if (!justSent) return
    clearLine()
    goToBottom()
  }, [justSent, goToBottom, clearLine])

  const edge = (pages: typeof olderPages, more: boolean, end: string) =>
    pages.failed ? <button className="chip" onClick={pages.retry}>Couldn’t load messages. Retrying…</button> : more ? 'Loading…' : end
  return (
    <div className="timeline-frame">
      <div className="timeline" ref={scroller} onScroll={onScroll} data-opening={showing ? undefined : ''}>
        <ol>
          <li ref={top} className="edge">{edge(olderPages, older, 'Start of the conversation')}</li>
          <MessageList messages={messages} unreadFrom={unreadFrom} />
          <li ref={bottom} className="edge" hidden={!newer}>{edge(newerPages, newer, '')}</li>
        </ol>
      </div>
      {jumpError && <p className="toast" role="status">{jumpError}</p>}
      {showing && (away || newer) && <button className="to-newest" aria-label="Go to the newest message" onClick={showNewest}>↓</button>}
    </div>
  )
}
