import {memo, useState, type CSSProperties} from 'react'
import type {Message} from '@/chat/api'
import {Boundary, Contributions} from './Boundary'
import {useChat, useComposers, useFacet} from './context'
import {formatTime} from './dates'
import {messageActionsFacet, messageExtrasFacet, messageMenuTopFacet, messageRenderersFacet, pickActions, pickRenderer, type MessageExtra} from './extensionPoints'
import {useHold, useSwipe} from './gestures'
import {MessageMenu} from './MessageMenu'
import {TrustNote} from './TrustNote'
import {Day} from './When'

const Extras = ({message, place}: {message: Message; place: MessageExtra['place']}) =>
  <Contributions items={useFacet(messageExtrasFacet).filter(extra => extra.place === place)} props={{message}} />

const STATUS: Partial<Record<Message['status'], string>> = {sending: 'Sending…', waiting: 'Not sent yet. Trying again…'}
const whenOf = ({status, edited, sentAt}: Message) => `${edited ? 'edited · ' : ''}${STATUS[status] ?? formatTime(sentAt)}`

const MessageRow = memo(({message, startsGroup}: {message: Message; startsGroup: boolean}) => {
  const chat = useChat()
  const composers = useComposers()
  const renderer = pickRenderer(useFacet(messageRenderersFacet), message)
  const actions = pickActions(useFacet(messageActionsFacet), message, chat)
  const tops = pickActions(useFacet(messageMenuTopFacet), message, chat)
  const hasMenu = actions.length > 0 || tops.length > 0
  const [menu, setMenu] = useState(false)
  const hold = useHold(hasMenu ? () => setMenu(true) : null)
  const swiped = actions.findLast(action => action.swipeIcon)
  const swipe = useSwipe(swiped ? () => void swiped.run(message, {chat, compose: mode => composers.start(message.roomId, mode)}) : null)
  return (
    <li className={`message${message.mine ? ' mine' : ''}${startsGroup ? ' starts' : ''}`} data-id={message.id} data-event={message.eventId ?? undefined} data-status={message.status} data-trust={message.trustIssue?.level} data-swipe-icon={swiped?.swipeIcon} {...swipe}>
      {startsGroup && !message.mine && <span className="sender">{message.senderName}</span>}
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
        {hasMenu && <button className="more" aria-label="Message options" onClick={() => setMenu(true)}>⋯</button>}
      </div>
      {menu && <MessageMenu message={message} tops={tops} actions={actions} onClose={() => setMenu(false)} />}
      <Extras message={message} place="below" />
    </li>
  )
})

const GROUP_GAP_MS = 5 * 60_000
const dayOf = (message: Message) => new Date(message.sentAt).toDateString()

/** Whether it says who it's from. */
export const startsGroup = (previous: Message | undefined, message: Message) =>
  !previous || dayOf(previous) !== dayOf(message) || previous.senderId !== message.senderId || message.sentAt - previous.sentAt > GROUP_GAP_MS

/** Rows for messages, with a heading for each day, and a line above `unreadFrom`, the server's
 *  id of the first unread one. `before` is the message before them, if there is one that isn't drawn. Goes inside a list. */
export const MessageList = ({messages, before, unreadFrom = null}: {messages: readonly Message[]; before?: Message; unreadFrom?: string | null}) =>
  // Flat, so each row keeps its own key: nested arrays are keyed by position, and older
  // messages arriving would rebuild every row.
  messages.flatMap((message, i) => {
    const previous = messages[i - 1]
    const unread = unreadFrom !== null && message.eventId === unreadFrom
    const newDay = !previous || dayOf(previous) !== dayOf(message)
    return [
      newDay && <li key={`day-${message.id}`} className="day"><Day at={message.sentAt} /></li>,
      unread && <li key="unread" className="unread-line">New messages</li>,
      <MessageRow key={message.id} message={message}
        startsGroup={unread || startsGroup(previous ?? before, message)} />,
    ]
  })
