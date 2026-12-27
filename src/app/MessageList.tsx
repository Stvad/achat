import {memo, useState, type CSSProperties} from 'react'
import type {Message} from '@/chat/api'
import {applicable, runAction} from './actions'
import {Boundary, Contributions} from './Boundary'
import type {ComposerMode} from './composers'
import {useChat, useChatData, useComposers, useFacet} from './context'
import {formatTime} from './dates'
import {actionsFacet, messageExtrasFacet, messageMenuTopFacet, messageRenderersFacet, pickActions, pickRenderer, type MessageExtra} from './extensionPoints'
import {useHold, useSwipe} from './gestures'
import {MessageMenu} from './MessageMenu'
import {TrustNote} from './TrustNote'
import {Day} from './When'

const Extras = ({message, place}: {message: Message; place: MessageExtra['place']}) =>
  <Contributions items={useFacet(messageExtrasFacet).filter(extra => extra.place === place)} props={{message}} />

const STATUS: Partial<Record<Message['status'], string>> = {sending: 'Sending…', waiting: 'Not sent yet. Trying again…'}
const whenOf = ({status, edited, isChanging, sentAt}: Message) => `${edited ? 'edited · ' : ''}${STATUS[isChanging ? 'sending' : status] ?? formatTime(sentAt)}`

const MessageRow = memo(({message, startsGroup, isNamed}: {message: Message; startsGroup: boolean; isNamed: boolean}) => {
  const chat = useChat()
  const composers = useComposers()
  const renderer = pickRenderer(useFacet(messageRenderersFacet), message)
  const at = {message, chat, compose: (mode: ComposerMode) => composers.start(message.roomId, mode)}
  const actions = applicable(useFacet(actionsFacet), at)
  const tops = pickActions(useFacet(messageMenuTopFacet), message, chat)
  const hasMenu = actions.length > 0 || tops.length > 0
  const [menu, setMenu] = useState(false)
  const hold = useHold(hasMenu ? () => setMenu(true) : null)
  const swiped = actions.findLast(action => action.swipeIcon)
  const swipe = useSwipe(swiped ? () => void runAction(swiped, at).catch(error => console.warn('Swiping didn’t work', error)) : null)
  return (
    <li className={`message${message.mine ? ' mine' : ''}${startsGroup ? ' starts' : ''}`} data-id={message.id} data-sender={message.mine ? 'You' : message.senderName} data-event={message.eventId ?? undefined} data-status={message.status} data-trust={message.trustIssue?.level} data-swipe-icon={swiped?.swipeIcon} {...swipe}>
      {startsGroup && !message.mine && <span className={isNamed ? 'sender' : 'sender unseen'}>{message.senderName}</span>}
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
 *  id of the first unread one. `rest` are those before them that aren't drawn. Goes inside a list. */
export const MessageList = ({roomId, messages, rest = [], unreadFrom = null}: {roomId: string; messages: readonly Message[]; rest?: readonly Message[]; unreadFrom?: string | null}) => {
  const person = useChatData(chat => chat.room(roomId)?.personId, [roomId])
  const isOther = ({mine, senderId}: Message) => !mine && senderId !== person
  /** Not in a chat with one person, unless somebody else wrote there too: one can join, or be a bot. */
  const isNamed = messages.some(isOther) || rest.some(isOther)
  // Flat, so each row keeps its own key: nested arrays are keyed by position, and older
  // messages arriving would rebuild every row.
  return messages.flatMap((message, i) => {
    const previous = messages[i - 1]
    const unread = unreadFrom !== null && message.eventId === unreadFrom
    const newDay = !previous || dayOf(previous) !== dayOf(message)
    return [
      newDay && <li key={`day-${message.id}`} className="day"><Day at={message.sentAt} /></li>,
      unread && <li key="unread" className="unread-line">New messages</li>,
      <MessageRow key={message.id} message={message} isNamed={isNamed}
        startsGroup={unread || startsGroup(previous ?? rest.at(-1), message)} />,
    ]
  })
}
