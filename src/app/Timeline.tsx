import {useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData, useJump, useJumpTarget, useMove, useWholeChat} from './context'
import {useDrawnPart} from './drawnPart'
import type {Jump} from './jumps'
import {rowOf, useKeepPlace, type Scroller} from './keepPlace'
import {hasJustLeft, uncovered} from './leave'
import {MessageList} from './MessageList'
import {LANDING_MS, useOpening} from './opening'
import {hrefNow, roomHref, routeNow} from './route'
import {SECOND_TAP_MS} from './settled'
import {Undrawn} from './Undrawn'
import {placeIn, rowsAt, useSteadyScroll, type Place} from './steadyScroll'
import {useWaysBack} from './waysBack'

const RETRY_MS = 5000
const AHEAD_PX = 600

/** Loads another page whenever `marker`, above the first message or below the last, comes near the visible part. */
export const usePages = (scroller: RefObject<Element | null>, marker: RefObject<Element | null>, more: boolean, load: () => Promise<void>) => {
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

/** To a place before, not to a message that somebody asked for. */
const isWayBack = ({top}: Jump) => top !== undefined

/** Goes to the message someone asked to see. If that isn't in this list, the room changes to the one where it is. */
const useJumping = (roomId: string, scroller: Scroller, messages: readonly Message[], {atBottom, here: rowsHere, goTo, goToBottom}: Steady, leaveFor: (row: HTMLElement) => void, drawBackTo: (id: string) => void) => {
  const chat = useChat()
  const {here} = chat.around
  const move = useMove()
  const {jump, done, ask} = useJumpTarget(roomId)
  /** Only in an older place. The jump can lead out of it again. */
  const [cameFrom] = useState(here === null ? undefined : jump?.cameFrom)
  const goElsewhere = useJump()
  const [failed, setFailed] = useState<{jump: Jump; isQuiet?: boolean} | null>(null)
  const [target, setTarget] = useState<{jump: Jump; id: string} | null>(null)
  // Only once the failure is known here, or the view would count as read for a moment.
  useEffect(() => { if (failed) done(failed.jump) }, [failed, done])
  useEffect(() => () => { if (jump) done(jump) }, [jump, done]) // left before it was found
  useEffect(() => {
    if (!jump) return
    const {eventId} = jump
    if (eventId === null) {
      goToBottom()
      return done(jump)
    }
    let stale = false
    const from = hrefNow()
    setFailed(null)
    chat.history.find(roomId, eventId).then(async ({id, around}) => {
      if (around !== here) await uncovered(from)
      if (stale) return
      if (around !== here) {
        // From one older place to another, the way back stays the first one's.
        const place = here === null ? placeIn(rowsHere()) : cameFrom
        return move(roomId, around, {...jump, cameFrom: jump.fromHere ? place : undefined})
      }
      drawBackTo(id)
      setTarget({jump, id})
    }, async () => {
      if (stale) return
      if (eventId === here) return move(roomId, null, jump) // without it there's no older place
      // The server may have been too slow to say that it's in a thread. By now it's here.
      const threadId = chat.threads.here === null && !isWayBack(jump) ? await chat.threads.of(roomId, eventId) : null
      if (stale) return
      setFailed({jump, isQuiet: threadId !== null})
      if (threadId === null) return
      void goElsewhere(roomId, eventId, {replace: true})
    })
    return () => { stale = true }
  }, [chat, here, roomId, jump, done, goElsewhere, move, drawBackTo, goToBottom, rowsHere, cameFrom])
  const landing = target?.jump === jump ? target : null
  useLayoutEffect(() => {
    const row = landing && rowOf(scroller, landing.id)
    if (!row) return
    const {fromHere, top} = landing.jump
    if (fromHere) leaveFor(row)
    else goTo(row, top ?? 'middle')
    if (!isWayBack(landing.jump)) flash(row)
    else if (atBottom.current) goToBottom() // what came meanwhile may be just below the edge
    done(landing.jump)
  }, [scroller, landing, messages, atBottom, goTo, goToBottom, leaveFor, done])
  useEffect(() => {
    if (!landing) return
    const timer = setTimeout(() => setFailed({jump: landing.jump}), LANDING_MS)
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
  return {jump, failed: failed !== null, notFound: failed !== null && !failed.isQuiet && !isWayBack(failed.jump), cameFrom, goToFound}
}

/** What someone looking at old messages needs to get back to the newest. */
const useWayToNewest = (roomId: string) => {
  const {here} = useChat().around
  const wholeChat = useWholeChat()
  const move = useMove()
  const [isGoing, setIsGoing] = useState(false)
  // Only what's in the room itself shows what was sent.
  const sending = useChatData(() => {
    const last = here === null ? undefined : wholeChat.messages(roomId).at(-1)
    return last && (last.mine && ['sending', 'waiting'].includes(last.status) ? last.id : '')
  }, [wholeChat, roomId, here])
  /** One can still be on its way from before. Unknown until the room has loaded. */
  const before = useRef<string>(undefined)
  useEffect(() => {
    if (sending === undefined) return
    before.current ??= sending
    if (sending && sending !== before.current) move(roomId, null, {eventId: null})
  }, [roomId, sending, move])
  return {
    /** To a place there. Without one it's as when the room is opened, so at the first unread message. */
    leave: (to?: Place) => move(roomId, null, to ?? null),
    isGoing,
    /** Goes on reading there from the last message here. */
    goOn: async (last: Message | undefined) => {
      setIsGoing(true)
      const from = hrefNow()
      const eventId = last?.eventId ?? null
      const isThere = eventId !== null && await wholeChat.history.loadBackTo(roomId, eventId).then(() => true, () => false)
      await uncovered(from)
      if (routeNow().around === here) move(roomId, null, isThere ? {eventId} : null)
      else setIsGoing(false)
    },
  }
}

export const Timeline = ({roomId, covered}: {roomId: string; covered: boolean}) => {
  const chat = useChat()
  const messages = useChatData(c => c.messages(roomId), [roomId])
  const older = useChatData(c => c.history.hasOlder(roomId), [roomId])
  const newer = useChatData(c => c.history.hasNewer(roomId), [roomId])
  const isOld = chat.around.here !== null
  const isCutOff = useChatData(c => c.history.isCutOff(roomId), [roomId])
  const before = useChatData(c => c.replaced.before(roomId), [roomId])
  const scroller = useRef<HTMLDivElement>(null)
  const [top, bottom] = [useRef<HTMLLIElement>(null), useRef<HTMLLIElement>(null)]
  const {part, rest, drawMore, drawBackTo} = useDrawnPart(messages)
  const steady = useSteadyScroll(scroller, part, !isOld)
  const {away, lost, goToBottom} = steady
  const {canGoBack, leaveFor, goBack, forgetReached} = useWaysBack(steady, part)
  const {jump, failed, notFound, cameFrom, goToFound} = useJumping(roomId, scroller, part, steady, leaveFor, drawBackTo)
  const hasWayBack = canGoBack || cameFrom !== undefined
  // Until it's at its message, an older place is at its first one, where nobody has asked for more.
  const [isPlaced, setPlaced] = useState(!isOld || !jump)
  useEffect(() => { if (!jump) setPlaced(true) }, [jump])
  const pages = usePages(scroller, top, isPlaced && (older || rest.length > 0), async () => {
    drawMore()
    if (rest.length === 0) await chat.history.loadOlder(roomId)
  })
  const newerPages = usePages(scroller, bottom, isPlaced && newer, () => chat.history.loadNewer(roomId))
  const {showing, unreadFrom, ahead, sure, vouch, doubt, clear: clearLine} = useOpening(roomId, scroller, part, steady, {jumping: jump !== null, failed})
  // Again whenever the view is to go there, because the list may have started anew since it was found first.
  useLayoutEffect(() => { if (unreadFrom) drawBackTo(unreadFrom) }, [unreadFrom, ahead, drawBackTo])
  const stay = useKeepPlace(roomId, scroller, part, steady, {drawBackTo, doubt, jumping: jump !== null})
  const settled = showing && !lost
  const readSoon = useMarkRead(roomId, scroller, steady, messages, {ready: settled && sure && !jump && !failed && !covered, unreadFrom})

  const onScroll = () => {
    steady.onScroll()
    forgetReached()
    readSoon()
  }
  const {leave, goOn, isGoing} = useWayToNewest(roomId)
  const news = useChatData(c => (isOld && c.room(roomId)?.unreadInRoom) || 0, [roomId, isOld])
  const hasQuietNews = useChatData(c => isOld && !!c.room(roomId)?.quietNews, [roomId, isOld])
  const wentBack = useRef(-Infinity)
  /** `useSettled` would also drop a tap right after somebody scrolled up, when the button has just come. */
  const isSecondTap = ({timeStamp}: MouseEvent) => timeStamp - wentBack.current < SECOND_TAP_MS || hasJustLeft(timeStamp)
  const showPlaceBefore = (tap: MouseEvent) => {
    if (isSecondTap(tap)) return
    wentBack.current = tap.timeStamp
    if (!canGoBack) return leave(cameFrom)
    vouch()
    goBack()
  }
  const showNewest = (tap: MouseEvent) => {
    if (isSecondTap(tap)) return
    if (isOld) return leave()
    vouch()
    goToBottom()
  }

  const last = messages.at(-1)
  const justSent = last?.mine && last.status === 'sending' ? last.id : null
  useLayoutEffect(() => {
    if (!justSent) return
    clearLine()
    stay()
    goToBottom()
  }, [justSent, goToBottom, clearLine, stay])

  const told = news ? `, ${news} new` : hasQuietNews ? '. There’s something new' : ''
  const badge = news > 0 ? <span className="badge">{news}</span> : hasQuietNews && <span className="badge dot quiet-news" />
  return (
    <div className="timeline-frame">
      <div className="timeline" ref={scroller} onScroll={onScroll} onPointerDown={vouch} onWheel={vouch} onKeyDown={vouch} data-opening={settled ? undefined : ''}>
        <ol>
          <li ref={top} className="edge">
            {pages.failed ? <button className="chip" onClick={pages.retry}>Couldn’t load older messages. Retrying…</button> : older || rest.length > 0 ? 'Loading…' : isCutOff ? 'You can’t see how this thread began' : chat.threads.here ? 'Start of the thread' : before ? <a href={roomHref(before)}>Older messages are in the room before this one</a> : 'Start of the conversation'}
          </li>
          <Undrawn messages={useDeferredValue(rest, [])} onFound={goToFound} />
          <MessageList roomId={roomId} messages={part} rest={rest} unreadFrom={unreadFrom} />
          {isOld && (
            <li ref={bottom} className="edge">
              {newerPages.failed ? <button className="chip" onClick={newerPages.retry}>Couldn’t load newer messages. Retrying…</button> : newer ? 'Loading…'
                : <button className="chip" disabled={isGoing} onClick={() => void goOn(last)}>Go on to the newest messages</button>}
            </li>
          )}
        </ol>
      </div>
      {settled && away && hasWayBack && <button className="way-back" aria-label={`Back to where you were${told}`} onClick={showPlaceBefore}>↓ Back{badge}</button>}
      {/* There also while it's hidden, because `mark-read` presses it. */}
      {settled && away && <button className="to-newest" hidden={hasWayBack} aria-label={`Go to the newest message${told}`} onClick={showNewest}>↓{badge}</button>}
      {notFound ? <p className="toast" role="status">Couldn’t find that message.</p> : (jump || !settled) && <p className="toast waiting" role="status">Loading messages…</p>}
    </div>
  )
}
