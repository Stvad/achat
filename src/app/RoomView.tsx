import {Component, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData, useFacet} from './context'
import {formatDay, formatTime} from './dates'
import {composerActionsFacet, messageRenderersFacet, pickRenderer} from './extensionPoints'

/** One broken renderer must not take the conversation down with it. */
class RenderBoundary extends Component<{fallback: ReactNode; children: ReactNode}, {failed: boolean}> {
  state = {failed: false}
  static getDerivedStateFromError = () => ({failed: true})
  render = () => (this.state.failed ? this.props.fallback : this.props.children)
}

const MessageRow = memo(({message, startsGroup}: {message: Message; startsGroup: boolean}) => {
  const renderer = pickRenderer(useFacet(messageRenderersFacet), message)
  return (
    <li className={`message${message.mine ? ' mine' : ''}${startsGroup ? ' starts' : ''}`} data-status={message.status}>
      {startsGroup && !message.mine && <span className="sender">{message.senderName}</span>}
      <div className="bubble">
        <RenderBoundary key={renderer?.id} fallback={<p className="text">{message.body}</p>}>
          {renderer && <renderer.Component message={message} />}
        </RenderBoundary>
        {message.trustIssue && <span className={message.trustIssue.severe ? 'trust severe' : 'trust'}>{message.trustIssue.text}</span>}
        <span className="meta">
          {message.edited && 'edited · '}
          {message.status === 'failed' ? 'Not sent' : message.status === 'sending' ? 'Sending…'
            : formatTime(message.sentAt)}
        </span>
      </div>
      {message.reactions.length > 0 && (
        <span className="reactions">{message.reactions.map(r => <span key={r.key} className={r.mine ? 'chip mine' : 'chip'}>{r.key} {r.count}</span>)}</span>
      )}
    </li>
  )
})

const GROUP_GAP_MS = 5 * 60_000
const dayOf = (message: Message) => new Date(message.sentAt).toDateString()

const NEAR_BOTTOM_PX = 80
const RETRY_MS = 5000

/** Follows new messages at the bottom. Anywhere else, keeps what's being read in place when
 *  messages are added above or below it, or images above finish loading. */
const useSteadyScroll = (scroller: RefObject<HTMLDivElement | null>, content: unknown) => {
  const atBottom = useRef(true)
  const anchor = useRef<{element: Element; top: number} | null>(null)

  const remember = useCallback(() => {
    const el = scroller.current!
    atBottom.current = el.scrollHeight - el.clientHeight - el.scrollTop < NEAR_BOTTOM_PX
    const edge = el.getBoundingClientRect().top
    const element = [...el.querySelectorAll('.message')].find(row => row.getBoundingClientRect().bottom > edge)
    anchor.current = element ? {element, top: element.getBoundingClientRect().top - edge} : null
  }, [scroller])

  const settle = useCallback(() => {
    const el = scroller.current!
    const shift = atBottom.current ? el.scrollHeight - el.clientHeight - el.scrollTop
      : anchor.current?.element.isConnected ? anchor.current.element.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.current.top : 0
    // Writing scrollTop stops an iPhone's momentum scrolling, so only when it matters.
    if (Math.abs(shift) >= 1) el.scrollTop += shift
  }, [scroller])

  useLayoutEffect(settle, [settle, content])
  useEffect(() => {
    const el = scroller.current!
    const observer = new ResizeObserver(settle) // images load and the keyboard opens later
    observer.observe(el)
    observer.observe(el.firstElementChild!)
    return () => observer.disconnect()
  }, [scroller, settle])

  return {atBottom, onScroll: remember}
}

const Timeline = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const messages = useChatData(c => c.messages(roomId), [roomId])
  const scroller = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLLIElement>(null)
  const {atBottom, onScroll} = useSteadyScroll(scroller, messages)
  const more = useChatData(c => c.hasOlder(roomId), [roomId])
  const [pages, setPages] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!more || error) return
    let asked = false
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting || asked) return
      asked = true
      try {
        await chat.loadOlder(roomId)
        setPages(n => n + 1)
      } catch (e) {
        setError((e as Error).message)
      }
    }, {root: scroller.current, rootMargin: '600px 0px 0px'})
    observer.observe(top.current!)
    return () => observer.disconnect()
    // An observer reports only changes, so each page needs a new one: a page of joins and
    // leaves adds nothing visible and leaves the marker where it was.
  }, [chat, roomId, more, error, pages])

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

  const lastId = messages.at(-1)?.id
  useEffect(() => {
    const read = () => document.visibilityState === 'visible' && atBottom.current && void chat.markRead(roomId).catch(() => {})
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [chat, roomId, lastId, atBottom])

  return (
    <div className="timeline" ref={scroller} onScroll={onScroll}>
      <ol>
        <li ref={top} className="older">
          {error ? <button className="chip" onClick={() => setError('')}>Couldn’t load older messages. Retrying…</button> : more ? 'Loading…' : 'Start of the conversation'}
        </li>
        {/* Flat, so each row keeps its own key: nested arrays are keyed by position, and older
            messages arriving would rebuild every row. */}
        {messages.flatMap((message, i) => {
          const previous = messages[i - 1]
          const newDay = !previous || dayOf(previous) !== dayOf(message)
          return [
            newDay && <li key={`day-${message.id}`} className="day">{formatDay(message.sentAt)}</li>,
            <MessageRow key={message.id} message={message}
              startsGroup={newDay || previous.senderId !== message.senderId || message.sentAt - previous.sentAt > GROUP_GAP_MS} />,
          ]
        })}
      </ol>
    </div>
  )
}

const touch = matchMedia('(pointer: coarse)')

const Composer = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const actions = useFacet(composerActionsFacet)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const send = () => {
    const body = text.trim()
    if (!body) return
    setText('')
    setError('')
    chat.sendText(roomId, body).catch(() => {
      setError('That didn’t send. Your text is back in the box.')
      setText(current => current || body)
    })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    // On phones Enter makes a new line, as in every other phone chat app.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || touch.matches) return
    event.preventDefault()
    send()
  }
  return (
    <footer className="composer">
      {error && <p className="error" role="alert">{error}</p>}
      {actions.map(({id, Component}) => <Component key={id} roomId={roomId} />)}
      <textarea rows={1} value={text} onChange={e => setText(e.target.value)} onKeyDown={onKeyDown} placeholder="Message" aria-label="Message" enterKeyHint={touch.matches ? 'enter' : 'send'} />
      <button className="primary" onClick={send} disabled={!text.trim()}>Send</button>
    </footer>
  )
}

export const RoomView = ({roomId}: {roomId: string}) => {
  const room = useChatData(c => c.room(roomId), [roomId])
  if (!room) return <p className="quiet pad">You’re not in this room, or it hasn’t loaded yet. <a href="#/">All rooms</a></p>
  return (
    <>
      <header className="bar">
        <a href="#/" className="icon-button back" aria-label="Back to rooms">‹</a>
        <h2>{room.name}</h2>
        <span className="quiet">{room.encrypted ? 'Encrypted' : 'Not encrypted'}</span>
      </header>
      <Timeline roomId={roomId} />
      {!room.invited && <Composer roomId={roomId} />}
    </>
  )
}
