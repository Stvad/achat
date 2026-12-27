import {memo, useMemo, useState, type CSSProperties, type PointerEvent} from 'react'
import type {Message} from '@/chat/api'
import {doesApply, isInMenu, runAction, useActions, usePlaceOf} from './actions'
import {Boundary, Contributions} from './Boundary'
import {useChat, useChatData, useFacet} from './context'
import {formatTime} from './dates'
import {messageExtrasFacet, messageGroupsFacet, messageMenuTopFacet, messageRenderersFacet, judge, pickRenderer, type MessageExtra} from './extensionPoints'
import {useHold, useSwipe} from './gestures'
import {MessageBar} from './MessageBar'
import {MessageMenu} from './MessageMenu'
import {personHref, useRoute} from './route'
import {TrustNote} from './TrustNote'
import {Day} from './When'

const Extras = ({message, place}: {message: Message; place: MessageExtra['place']}) =>
  <Contributions items={useFacet(messageExtrasFacet).filter(extra => extra.place === place)} props={{message}} />

/** Leads to the page about that person, over the thread that's open, if any. */
const Sender = ({roomId, senderId, senderName}: Pick<Message, 'roomId' | 'senderId' | 'senderName'>) =>
  <a className="sender" tabIndex={-1} href={personHref(roomId, senderId, useRoute().threadId)}>{senderName}</a>

const STATUS: Partial<Record<Message['status'], string>> = {sending: 'Sending…', waiting: 'Not sent yet. Trying again…'}
const whenOf = ({status, edited, isChanging, sentAt}: Message) => `${edited ? 'edited · ' : ''}${STATUS[isChanging ? 'sending' : status] ?? formatTime(sentAt)}`

let mouse = {x: -1, y: -1}
/** By a hand on a mouse that isn't selecting text. When messages move under one that's still, the bar of another would come
 *  up there, and take the second half of a double click. */
const isMoved = ({pointerType, buttons, screenX, screenY}: PointerEvent) => {
  const isElsewhere = screenX !== mouse.x || screenY !== mouse.y
  mouse = {x: screenX, y: screenY}
  return pointerType === 'mouse' && buttons === 0 && isElsewhere
}
/** What's below a message, such as reactions, has things of its own to show. Nor is a sheet that was opened from it part of it. */
const isAt = ({currentTarget, target}: PointerEvent) => {
  const bubble = currentTarget.querySelector('.bubble')!
  return bubble.contains(target as Node) || !(bubble.compareDocumentPosition(target as Node) & Node.DOCUMENT_POSITION_FOLLOWING)
}

const MessageRow = memo(({message, startsGroup, isNamed, hasBeside}: {message: Message; startsGroup: boolean; isNamed: boolean; hasBeside: boolean}) => {
  const chat = useChat()
  const renderer = pickRenderer(useFacet(messageRenderersFacet), message)
  const {at, start} = usePlaceOf(message)
  const actions = useActions('message').filter(action => doesApply(action, at))
  const tops = useFacet(messageMenuTopFacet).filter(top => judge(() => top.applies?.(message, chat) ?? true))
  const hasMenu = actions.some(isInMenu) || tops.length > 0
  const [menu, setMenu] = useState(false)
  const [isPointedAt, setPointedAt] = useState(false)
  const hold = useHold(hasMenu ? () => setMenu(true) : null)
  const swiped = actions.findLast(action => action.swipeIcon)
  const swipe = useSwipe(swiped ? () => void runAction(swiped, start()) : null)
  return (
    <li className={`message${message.mine ? ' mine' : ''}${startsGroup ? ' starts' : ''}${hasBeside ? ' has-beside' : ''}`} data-id={message.id} data-sender={message.mine ? 'You' : message.senderName} data-event={message.eventId ?? undefined} data-status={message.status} data-trust={message.trustIssue?.level} data-swipe-icon={swiped?.swipeIcon} {...swipe}
      onPointerMoveCapture={event => { if (isMoved(event)) setPointedAt(isAt(event)) }} onPointerLeave={() => setPointedAt(false)}>
      {startsGroup && !message.mine && (isNamed ? <Sender {...message} /> : <span className="sender unseen">{message.senderName}</span>)}
      {startsGroup && hasBeside && <div className="beside"><Extras message={message} place="beside" /></div>}
      <div className="bubble" data-menu={hasMenu || undefined} style={{'--when': JSON.stringify(whenOf(message))} as CSSProperties} {...hold}>
        <Extras message={message} place="top" />
        <Boundary key={renderer?.id} fallback={<p className="text">{message.body}</p>}>
          {renderer ? <renderer.Component message={message} /> : <p className="text">{message.body}</p>}
        </Boundary>
        <Extras message={message} place="bottom" />
        {message.trustIssue && <TrustNote issue={message.trustIssue} />}
        <span className="meta">
          {message.status === 'failed'
            ? <button className="not-sent" onClick={() => setMenu(true)}><b>Not sent</b>{message.notSentBecause && `: ${message.notSentBecause}`} ›</button>
            : whenOf(message)}
        </span>
        {hasMenu && <div className={isPointedAt ? 'message-bar' : undefined}>
          {isPointedAt && <MessageBar message={message} />}
          <button className="more" aria-label="Message options" onClick={() => setMenu(true)}>⋯</button>
        </div>}
      </div>
      {menu && <MessageMenu message={message} tops={tops} onClose={() => setMenu(false)} />}
      <Extras message={message} place="below" />
    </li>
  )
})

const dayOf = (message: Message) => new Date(message.sentAt).toDateString()

/** Then a message always begins a new group, and so says who it's from. For the rest there's `messageGroupsFacet`. */
export const isApart = (previous: Message | undefined, message: Message): boolean =>
  !previous || previous.senderId !== message.senderId || dayOf(previous) !== dayOf(message)

/** Whether a message begins a new group. Asked once for two messages as they are: with each new message, all are drawn. */
const useGroups = () => {
  const reasons = useFacet(messageGroupsFacet)
  return useMemo(() => {
    const known = new WeakMap<Message, {previous: Message; begins: boolean}>()
    return (previous: Message | undefined, message: Message): boolean => {
      if (!previous || isApart(previous, message)) return true
      const before = known.get(message)
      if (before?.previous === previous) return before.begins
      const begins = reasons.some(reason => reason.begins(previous, message))
      known.set(message, {previous, begins})
      return begins
    }
  }, [reasons])
}

/** Rows for messages, with a heading for each day, and a line above `unreadFrom`, the server's
 *  id of the first unread one. `rest` are those before them that aren't drawn. Goes inside a list. */
export const MessageList = ({roomId, messages, rest = [], unreadFrom = null}: {roomId: string; messages: readonly Message[]; rest?: readonly Message[]; unreadFrom?: string | null}) => {
  const startsGroup = useGroups()
  const person = useChatData(chat => chat.room(roomId)?.personId, [roomId])
  const isOther = ({mine, senderId}: Message) => !mine && senderId !== person
  /** Not in a chat with one person, unless somebody else wrote there too: one can join, or be a bot. */
  const isNamed = messages.some(isOther) || rest.some(isOther)
  const one = (messages.find(({mine}) => !mine) ?? rest.find(({mine}) => !mine))?.senderId
  const isAnother = ({mine, senderId}: Message) => !mine && senderId !== one
  /** A chat with one person needn't be marked as one. Until it's known who is there, nothing moves aside for a face. */
  const others = useChatData(chat => (isNamed ? chat.identities.others(roomId)?.filter(({invited}) => !invited).length ?? 0 : 0), [roomId, isNamed])
  const isInGroup = isNamed && (others > 1 || messages.some(isAnother) || rest.some(isAnother))
  const hasBeside = useFacet(messageExtrasFacet).some(({place}) => place === 'beside') && isInGroup
  // Flat, so each row keeps its own key: nested arrays are keyed by position, and older
  // messages arriving would rebuild every row.
  return messages.flatMap((message, i) => {
    const previous = messages[i - 1]
    const unread = unreadFrom !== null && message.eventId === unreadFrom
    const newDay = !previous || dayOf(previous) !== dayOf(message)
    return [
      newDay && <li key={`day-${message.id}`} className="day"><Day at={message.sentAt} /></li>,
      unread && <li key="unread" className="unread-line">New messages</li>,
      <MessageRow key={message.id} message={message} isNamed={isNamed} hasBeside={hasBeside && !message.mine}
        startsGroup={unread || startsGroup(previous ?? rest.at(-1), message)} />,
    ]
  })
}
