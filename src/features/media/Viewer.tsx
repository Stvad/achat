import {useEffect, useRef, useState, type PointerEvent, type ReactNode} from 'react'
import {useAction, usePlaceOf} from '@/app/actions'
import {useChat, useChatData} from '@/app/context'
import {QuoteWarning} from '@/app/QuoteWarning'
import {goInstead, panelHref} from '@/app/route'
import {save} from '@/app/save'
import type {FileOf, Message, TrustIssue} from '@/chat/api'
import {captionOf} from '@/chat/words'
import {Cover} from './Cover'
import {uncovering, useCovered} from './covered'
import {useBlobUrl} from './useBlobUrl'
import {FIT, keepInside, zoomAt, type View} from './zoom'

const DOUBLE_TAP = {ms: 300, px: 30, scale: 2.5}
const SWIPE_PX = 60
const TAP_PX = 10

interface Ways {
  onSwipe(by: -1 | 1): void
  onClose(): void
}
/** Goes where a finger went that moved this far, and says whether it leads anywhere. */
const follow = (x: number, y: number, {onSwipe, onClose}: Ways): boolean => {
  if (Math.abs(x) > SWIPE_PX && Math.abs(x) > Math.abs(y)) onSwipe(x < 0 ? 1 : -1)
  else if (y > SWIPE_PX * 1.5) onClose()
  else return false
  return true
}

/** One that its sender hid, until someone taps. A phone has no other way past it than swiping. */
const Covered = ({picture, ...ways}: Ways & {picture: Viewable}) => {
  /** Null without a finger, or with more than one. */
  const start = useRef<{x: number; y: number} | null>(null)
  /** A mouse that was dragged clicks too. */
  const moved = useRef(false)
  const {onClick, ...label} = uncovering(picture, pictureId(picture))
  return (
    <button
      className="stage" {...label}
      onPointerDown={event => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        start.current = event.isPrimary ? {x: event.clientX, y: event.clientY} : null
        moved.current = !event.isPrimary
      }}
      onPointerUp={event => {
        if (!start.current) return
        const [x, y] = [event.clientX - start.current.x, event.clientY - start.current.y]
        start.current = null
        moved.current = Math.hypot(x, y) > TAP_PX
        follow(x, y, ways)
      }}
      onClick={event => { if (!moved.current || event.detail === 0) onClick(event) }} // a key counts always
    ><Cover file={picture} /></button>
  )
}

const Zoomable = ({url, alt, onError, ...ways}: Ways & {url: string; alt: string; onError(): void}) => {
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
    if ((view.scale === 1 && follow(x, y, ways)) || Math.hypot(x, y) > TAP_PX) return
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

/** Not `Message.id`: the address outlives the list, and in the next one that can be another picture's. One that isn't sent yet
 *  is found by the same address afterwards too, until achat is opened anew. */
export const pictureId = ({eventId, transactionId}: Pick<Message, 'eventId' | 'transactionId'>) => eventId ?? transactionId ?? ''
const isPicture = (message: Message) => message.kind === 'm.image'

const ForwardButton = ({message, onError}: {message: Message; onError: (why: string) => void}) => {
  const forward = useAction('message', 'forward', usePlaceOf(message))
  return forward && <button className="chip" onClick={() => void forward().catch((e: Error) => onError(e.message))}>Forward</button>
}

/** For somebody who can't see it. */
export const altOf = (message: Pick<Message, 'body' | 'caption' | 'content'>) => captionOf(message) || message.body

type Viewable = FileOf & Pick<Message, 'id' | 'eventId' | 'transactionId' | 'body' | 'caption' | 'senderName' | 'sentAt'> & {/** Undefined until it's known. */ trustIssue: TrustIssue | null | undefined}
/** The one of `pictures` that `argument` names, by its `pictureId`, and ways to the others. `children` are buttons for it. */
export const PictureViewer = ({pictures, argument, hrefOf, onClose, children}: {pictures: readonly Viewable[]; argument: string | null; hrefOf: (id: string) => string; onClose: () => void; children?: ReactNode}) => {
  const chat = useChat()
  const at = pictures.findIndex(({eventId, transactionId}) => argument !== null && [eventId, transactionId].includes(argument))
  const message = pictures[at] as Viewable | undefined
  const isCovered = useCovered(message, message ? pictureId(message) : '')
  const wanted = message && !isCovered ? message.id : null
  const preview = useBlobUrl(wanted, () => chat.attachments.preview(message!), {online: true})
  const full = useBlobUrl(wanted, () => chat.media(message!), {online: true})
  /** Whose full picture this device can't show, such as a HEIC photo on Android. */
  const [unreadable, setUnreadable] = useState<string | null>(null)
  const go = (by: number) => {
    const next = pictures[at + by]
    // In place of this one, so that going back closes the viewer whatever was looked at.
    if (next) goInstead(hrefOf(pictureId(next)))
  }
  useEffect(() => {
    const onKey = ({key}: KeyboardEvent) => {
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
      {isCovered ? <Covered key={message.id} picture={message} onSwipe={go} onClose={onClose} />
        : url ? <Zoomable key={message.id} url={url} alt={altOf(message)} onSwipe={go} onClose={onClose} onError={() => setUnreadable(message.id)} />
        : <p className="quiet pad">{full.error ?? 'Loading…'}</p>}
      {at > 0 && <button className="viewer-step" data-side="left" aria-label="Previous picture" onClick={() => go(-1)}>‹</button>}
      {at < pictures.length - 1 && <button className="viewer-step" data-side="right" aria-label="Next picture" onClick={() => go(1)}>›</button>}
      <footer>
        <span className="viewer-about">
          {message.caption && <span>{captionOf(message) || 'Hidden words'}</span>}
          {/* The shell's own label is in the conversation, which this covers, and swiping gets here without passing it. */}
          {message.trustIssue && message.trustIssue.level !== 'sign' && <QuoteWarning issue={message.trustIssue} />}
          <small className="quiet">{message.senderName}, {new Date(message.sentAt).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'})}{message.trustIssue === undefined && ' · checking…'}</small>
        </span>
        {children}
        {/* Not the action, which loads the file first: a phone opens its share sheet only right after a tap. */}
        <button className="chip" disabled={!full.blob || message.trustIssue === undefined} onClick={() => void save(full.blob!, message.attachment!.filename)}>Save</button>
      </footer>
    </div>
  )
}

/** A panel, so the phone's back button closes it. */
export const Viewer = ({roomId, argument, onClose}: {roomId: string; argument: string | null; onClose: () => void}) => {
  const {threads: {here}} = useChat()
  const pictures = useChatData(c => c.messages(roomId).filter(isPicture), [roomId])
  const message = argument === null ? undefined : pictures.find(({eventId, transactionId}) => [eventId, transactionId].includes(argument))
  const [problem, setProblem] = useState('')
  return (
    <PictureViewer pictures={pictures} argument={argument} hrefOf={id => panelHref(roomId, 'photo', id, here)} onClose={onClose}>
      {problem && <p className="error" role="alert">{problem}</p>}
      {message && <ForwardButton message={message} onError={setProblem} />}
    </PictureViewer>
  )
}
