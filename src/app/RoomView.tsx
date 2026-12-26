import {memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject} from 'react'
import type {Message} from '@/chat/api'
import {Boundary, Contributions} from './Boundary'
import {useChat, useChatData, useComposers, useDraft, useFacet} from './context'
import {formatDay, formatTime} from './dates'
import {
  composerActionsFacet, messageActionsFacet, messageExtrasFacet, messageRenderersFacet, panelsFacet, pickActions, pickRenderer, roomActionsFacet,
  roomBannersFacet,
  type MessageExtra,
} from './extensionPoints'
import {MessageMenu, useHold} from './MessageMenu'
import {roomHref} from './route'
import {TrustNote} from './TrustNote'

const Extras = ({message, place}: {message: Message; place: MessageExtra['place']}) =>
  <Contributions items={useFacet(messageExtrasFacet).filter(extra => extra.place === place)} props={{message}} />

const STATUS: Partial<Record<Message['status'], string>> = {sending: 'Sending…', waiting: 'Not sent yet. Trying again…'}

const MessageRow = memo(({message, startsGroup}: {message: Message; startsGroup: boolean}) => {
  const chat = useChat()
  const renderer = pickRenderer(useFacet(messageRenderersFacet), message)
  const actions = pickActions(useFacet(messageActionsFacet), message, chat)
  const [menu, setMenu] = useState(false)
  const hold = useHold(actions.length > 0 ? () => setMenu(true) : null)
  return (
    <li className={`message${message.mine ? ' mine' : ''}${startsGroup ? ' starts' : ''}`} data-status={message.status}>
      {startsGroup && !message.mine && <span className="sender">{message.senderName}</span>}
      <div className="bubble" data-menu={actions.length > 0 || undefined} {...hold}>
        <Extras message={message} place="top" />
        <Boundary key={renderer?.id} fallback={<p className="text">{message.body}</p>}>
          {renderer && <renderer.Component message={message} />}
        </Boundary>
        <Extras message={message} place="bottom" />
        {message.trustIssue && <TrustNote issue={message.trustIssue} />}
        <span className="meta">
          {message.edited && 'edited · '}
          {message.status === 'failed'
            ? <button className="not-sent" onClick={() => setMenu(true)}><b>Not sent</b>{message.notSentBecause && `: ${message.notSentBecause}`} ›</button>
            : STATUS[message.status] ?? formatTime(message.sentAt)}
        </span>
        {actions.length > 0 && <button className="more" aria-label="Message options" onClick={() => setMenu(true)}>⋯</button>}
      </div>
      {menu && <MessageMenu message={message} actions={actions} onClose={() => setMenu(false)} />}
      <Extras message={message} place="below" />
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

const Timeline = ({roomId, covered}: {roomId: string; covered: boolean}) => {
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
    const read = () => !covered && document.visibilityState === 'visible' && atBottom.current && void chat.markRead(roomId).catch(() => {})
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [chat, roomId, lastId, atBottom, covered])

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
  const composers = useComposers()
  const {text, mode} = useDraft(roomId)
  const [error, setError] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (mode) box.current?.focus()
  }, [mode])
  const send = () => {
    const body = text.trim()
    if (!body) return
    composers.finish(roomId, {sent: true})
    setError('')
    const sent = mode ? mode.send({body}) : chat.sendText(roomId, {body})
    sent.catch(() => {
      setError('That didn’t send. Your text is back in the box.')
      composers.restore(roomId, body, mode)
    })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && mode) return composers.finish(roomId)
    // On phones Enter makes a new line, as in every other phone chat app.
    if (event.key !== 'Enter' || event.shiftKey || touch.matches) return
    event.preventDefault()
    send()
  }
  return (
    <footer className="composer">
      {error && <p className="error" role="alert">{error}</p>}
      {mode && <p className="mode"><span>{mode.label}</span><button className="chip" onClick={() => composers.finish(roomId)}>Cancel</button></p>}
      <Contributions items={actions} props={{roomId}} />
      <textarea ref={box} rows={1} value={text} onChange={e => composers.setText(roomId, e.target.value)} onKeyDown={onKeyDown} placeholder="Message" aria-label="Message" enterKeyHint={touch.matches ? 'enter' : 'send'} />
      <button className="primary" onClick={send} disabled={!text.trim()}>Send</button>
    </footer>
  )
}

const PanelView = ({roomId, panel, argument, onBack}: {roomId: string; panel: string; argument: string | null; onBack: () => void}) => {
  const found = useFacet(panelsFacet).find(({id}) => id === panel)
  return (
    <section className="panel" aria-label={found?.title}>
      <header className="bar">
        <button className="icon-button back" aria-label="Back to the conversation" onClick={onBack}>‹</button>
        <h2>{found?.title ?? 'Nothing here'}</h2>
      </header>
      <Boundary key={`${panel}/${argument}`} fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}>
        {found && <found.Component roomId={roomId} argument={argument} onClose={onBack} />}
      </Boundary>
    </section>
  )
}

const Invitation = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const [error, setError] = useState('')
  return (
    <div className="gate">
      <p>You’re invited to this room.</p>
      <button className="primary" onClick={() => void chat.join(roomId).catch((e: Error) => setError(e.message))}>Join</button>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

export const RoomView = ({roomId, panel, argument}: {roomId: string; panel: string | null; argument: string | null}) => {
  const roomActions = useFacet(roomActionsFacet)
  const banners = useFacet(roomBannersFacet)
  const room = useChatData(c => c.room(roomId), [roomId])
  /** Whether the entry before this one in the history is the room itself. */
  const [cameFromRoom, setCameFromRoom] = useState(!panel)
  useEffect(() => {
    if (!panel) setCameFromRoom(true)
  }, [panel])
  const closePanel = () => (cameFromRoom ? history.back() : location.replace(roomHref(roomId)))
  if (!room) return <p className="quiet pad">You’re not in this room, or it hasn’t loaded yet. <a href="#/">All rooms</a></p>
  return (
    <>
      <header className="bar">
        <a href="#/" className="icon-button back" aria-label="Back to rooms">‹</a>
        <h2>{room.name}</h2>
        <span className="quiet">{room.encrypted ? 'Encrypted' : 'Not encrypted'}</span>
        <Contributions items={roomActions} props={{roomId}} />
      </header>
      <div className="room-banners"><Contributions items={banners} props={{roomId}} /></div>
      {room.invited ? <Invitation roomId={roomId} /> : <><Timeline roomId={roomId} covered={!!panel} /><Composer roomId={roomId} /></>}
      {panel && <PanelView roomId={roomId} panel={panel} argument={argument} onBack={closePanel} />}
    </>
  )
}
