import {Component, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData, useFacet} from './context'
import {composerActionsFacet, messageRenderersFacet, pickRenderer} from './extensionPoints'

/** One broken renderer must not take the conversation down with it. */
class RenderBoundary extends Component<{fallback: ReactNode; children: ReactNode}, {failed: boolean}> {
  state = {failed: false}
  static getDerivedStateFromError = () => ({failed: true})
  render = () => (this.state.failed ? this.props.fallback : this.props.children)
}

const MessageRow = ({message, startsGroup}: {message: Message; startsGroup: boolean}) => {
  const renderer = pickRenderer(useFacet(messageRenderersFacet), message)
  return (
    <li className={`message${message.mine ? ' mine' : ''}${startsGroup ? ' starts' : ''}`} data-status={message.status}>
      {startsGroup && !message.mine && <span className="sender">{message.senderName}</span>}
      <div className="bubble">
        <RenderBoundary key={renderer?.id} fallback={<p className="text">{message.body}</p>}>
          {renderer && <renderer.Component message={message} />}
        </RenderBoundary>
        <span className="meta">
          {message.edited && 'edited · '}
          {message.status === 'failed' ? 'Not sent' : message.status === 'sending' ? 'Sending…'
            : new Date(message.sentAt).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}
        </span>
      </div>
      {message.reactions.length > 0 && (
        <span className="reactions">{message.reactions.map(r => <span key={r.key} className={r.mine ? 'chip mine' : 'chip'}>{r.key} {r.count}</span>)}</span>
      )}
    </li>
  )
}

const GROUP_GAP_MS = 5 * 60_000
const dayOf = (message: Message) => new Date(message.sentAt).toDateString()

const Timeline = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const messages = useChatData(c => c.messages(roomId), [roomId])
  const scroller = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLDivElement>(null)
  // Distance from the bottom survives both new messages and older ones added above.
  const fromBottom = useRef(0)
  const [more, setMore] = useState(true)
  const [error, setError] = useState('')
  const loading = useRef(false)

  useLayoutEffect(() => {
    const el = scroller.current!
    const stick = () => { el.scrollTop = el.scrollHeight - el.clientHeight - fromBottom.current }
    stick()
    const observer = new ResizeObserver(stick) // images and the keyboard change heights later
    observer.observe(el)
    observer.observe(el.firstElementChild!)
    return () => observer.disconnect()
  }, [messages])

  useEffect(() => {
    if (!more || error) return
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting || loading.current) return
      loading.current = true
      try {
        setMore(await chat.loadOlder(roomId))
      } catch (e) {
        setError((e as Error).message)
      }
      loading.current = false
    }, {root: scroller.current, rootMargin: '600px 0px 0px'})
    observer.observe(top.current!)
    return () => observer.disconnect()
    // Re-observing after each page asks again if the page was too short to push the marker away.
  }, [chat, roomId, more, error, messages.length])

  const lastId = messages.at(-1)?.id
  useEffect(() => {
    const read = () => document.visibilityState === 'visible' && fromBottom.current < 80 && void chat.markRead(roomId).catch(() => {})
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [chat, roomId, lastId])

  return (
    <div className="timeline" ref={scroller} onScroll={({currentTarget: el}) => { fromBottom.current = Math.max(0, el.scrollHeight - el.clientHeight - el.scrollTop) }}>
      <ol>
        <div ref={top} className="older">
          {error ? <button className="chip" onClick={() => setError('')}>Couldn’t load older messages. Try again</button> : more ? 'Loading…' : 'Start of the conversation'}
        </div>
        {messages.map((message, i) => {
          const previous = messages[i - 1]
          const newDay = !previous || dayOf(previous) !== dayOf(message)
          return [
            newDay && <li key={`day-${message.id}`} className="day">{new Date(message.sentAt).toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'})}</li>,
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
