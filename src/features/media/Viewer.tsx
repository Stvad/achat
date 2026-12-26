import {useEffect, useRef, useState, type PointerEvent} from 'react'
import {useChat, useChatData} from '@/app/context'
import {panelHref} from '@/app/route'
import type {Message} from '@/chat/api'
import {save} from './save'
import {useBlobUrl} from './useBlobUrl'
import {FIT, keepInside, zoomAt, type View} from './zoom'

const DOUBLE_TAP = {ms: 300, px: 30, scale: 2.5}
const SWIPE_PX = 60
const TAP_PX = 10

const Zoomable = ({url, alt, onSwipe, onClose, onError}: {url: string; alt: string; onSwipe(by: -1 | 1): void; onClose(): void; onError(): void}) => {
  const stage = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLImageElement>(null)
  const [view, setView] = useState<View>(FIT)
  /** How far an unzoomed picture is being pushed aside. */
  const [push, setPush] = useState({x: 0, y: 0})
  const fingers = useRef(new Map<number, {x: number; y: number}>())
  const lastTap = useRef({at: -Infinity, x: 0, y: 0})
  const start = useRef({x: 0, y: 0})
  /** Ends with the last finger, so lifting one of two isn't taken for a swipe. */
  const pinched = useRef(false)

  const fromMiddle = (x: number, y: number) => {
    const box = stage.current!.getBoundingClientRect()
    return {x: x - box.left - box.width / 2, y: y - box.top - box.height / 2}
  }
  const change = (next: (view: View) => View) => setView(before => {
    const {offsetWidth: width, offsetHeight: height} = picture.current!
    return keepInside(next(before), {width, height}, {width: stage.current!.clientWidth, height: stage.current!.clientHeight})
  })

  useEffect(() => {
    // Not through React, whose wheel listeners can't keep the page from zooming.
    const element = stage.current!
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      change(before => zoomAt(before, Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002)), fromMiddle(event.clientX, event.clientY)))
    }
    element.addEventListener('wheel', onWheel, {passive: false})
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return
    stage.current!.setPointerCapture(event.pointerId)
    fingers.current.set(event.pointerId, {x: event.clientX, y: event.clientY})
    if (fingers.current.size === 1) start.current = {x: event.clientX, y: event.clientY}
    else {
      pinched.current = true
      setPush({x: 0, y: 0})
    }
  }
  const onPointerMove = (event: PointerEvent) => {
    const before = fingers.current.get(event.pointerId)
    if (!before) return
    const now = {x: event.clientX, y: event.clientY}
    fingers.current.set(event.pointerId, now)
    const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1]
    if (other) {
      const distance = (a: {x: number; y: number}) => Math.max(1, Math.hypot(a.x - other.x, a.y - other.y))
      const middle = (a: {x: number; y: number}) => fromMiddle((a.x + other.x) / 2, (a.y + other.y) / 2)
      const [from, to] = [middle(before), middle(now)]
      change(at => zoomAt({...at, x: at.x + to.x - from.x, y: at.y + to.y - from.y}, distance(now) / distance(before), to))
    } else if (view.scale > 1) change(at => ({...at, x: at.x + now.x - before.x, y: at.y + now.y - before.y}))
    else if (!pinched.current) setPush({x: now.x - start.current.x, y: now.y - start.current.y})
  }
  const onPointerUp = (event: PointerEvent) => {
    if (!fingers.current.delete(event.pointerId) || fingers.current.size) return
    // Not `push`: a quick finger lifts before the last move is rendered.
    const [x, y] = [event.clientX - start.current.x, event.clientY - start.current.y]
    setPush({x: 0, y: 0})
    if (pinched.current) return void (pinched.current = false)
    if (view.scale === 1 && Math.abs(x) > SWIPE_PX && Math.abs(x) > Math.abs(y)) return onSwipe(x < 0 ? 1 : -1)
    if (view.scale === 1 && y > SWIPE_PX * 1.5) return onClose()
    if (Math.hypot(x, y) > TAP_PX) return
    const last = lastTap.current
    const double = event.timeStamp - last.at < DOUBLE_TAP.ms && Math.hypot(event.clientX - last.x, event.clientY - last.y) < DOUBLE_TAP.px
    lastTap.current = {at: double ? -Infinity : event.timeStamp, x: event.clientX, y: event.clientY}
    if (double) change(at => (at.scale > 1 ? FIT : zoomAt(at, DOUBLE_TAP.scale, fromMiddle(event.clientX, event.clientY))))
  }
  const onPointerCancel = (event: PointerEvent) => {
    fingers.current.delete(event.pointerId)
    if (!fingers.current.size) pinched.current = false
    setPush({x: 0, y: 0})
  }

  return (
    <div className="stage" ref={stage} {...{onPointerDown, onPointerMove, onPointerUp, onPointerCancel}}>
      <img ref={picture} src={url} alt={alt} draggable={false} onError={onError} style={{transform: `translate(${view.x + push.x}px, ${view.y + push.y}px) scale(${view.scale})`}} />
    </div>
  )
}

/** Lasts longer than `Message.id`, which starts over when the room is opened anew. */
const pictureId = ({eventId, id}: Message) => eventId ?? id
/** A picture opened from a thread stays among that thread's. No Matrix id has a space in it. */
export const photoHref = (message: Message, threadId: string | null) =>
  panelHref(message.roomId, 'photo', threadId === null ? pictureId(message) : `${threadId} ${pictureId(message)}`)
export const readPhoto = (argument: string): {threadId: string | null; picture: string} => {
  const [, threadId = null, picture] = /^(?:(\S+) )?(.*)$/s.exec(argument)!
  return {threadId, picture}
}
const isPicture = (message: Message) => message.kind === 'm.image'

/** A panel, so the phone's back button closes it. */
export const Viewer = ({roomId, argument, onClose}: {roomId: string; argument: string | null; onClose: () => void}) => {
  const chat = useChat()
  const {threadId, picture} = readPhoto(argument ?? '')
  const pictures = useChatData(c => (threadId === null ? c : c.threads.in(roomId, threadId)).messages(roomId).filter(isPicture), [roomId, threadId])
  const at = pictures.findIndex(({eventId, id}) => [eventId, id].includes(picture))
  const message = pictures[at] as Message | undefined
  const preview = useBlobUrl(message ? message.id : null, () => chat.attachments.preview(message!))
  const full = useBlobUrl(message ? message.id : null, () => chat.media(message!))
  /** Whose full picture this device can't show, such as a HEIC photo on Android. */
  const [unreadable, setUnreadable] = useState<string | null>(null)
  const go = (by: number) => {
    const next = pictures[at + by]
    // In place of this one, so that going back closes the viewer whatever was looked at.
    if (next) location.replace(photoHref(next, threadId))
  }
  useEffect(() => {
    const onKey = ({key}: KeyboardEvent) => {
      if (key === 'Escape') onClose()
      if (key === 'ArrowLeft') go(-1)
      if (key === 'ArrowRight') go(1)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })
  if (!message) return <p className="quiet pad viewer">This picture isn’t loaded. Go back and open it from the conversation.</p>
  const url = (unreadable === message.id ? undefined : full.url) ?? preview.url
  return (
    <div className="viewer">
      {url ? <Zoomable key={message.id} url={url} alt={message.caption ?? message.body} onSwipe={go} onClose={onClose} onError={() => setUnreadable(message.id)} />
        : <p className="quiet pad">{full.error ?? 'Loading…'}</p>}
      {at > 0 && <button className="viewer-step" data-side="left" aria-label="Previous picture" onClick={() => go(-1)}>‹</button>}
      {at < pictures.length - 1 && <button className="viewer-step" data-side="right" aria-label="Next picture" onClick={() => go(1)}>›</button>}
      <footer>
        <span className="viewer-about">
          {message.caption && <span>{message.caption}</span>}
          {/* The shell's own label is in the conversation, which this covers, and swiping gets here without passing it. */}
          {message.trustIssue && message.trustIssue.level !== 'sign' && <span className={`trust ${message.trustIssue.level}`}>{message.trustIssue.text}</span>}
          <small className="quiet">{message.senderName}, {new Date(message.sentAt).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'})}</small>
        </span>
        <button className="chip" disabled={!full.blob} onClick={() => void save(full.blob!, message.attachment!.filename)}>Save</button>
      </footer>
    </div>
  )
}
