import {useEffect, useState, useSyncExternalStore} from 'react'
import {useChat, useChatData} from '@/app/context'
import {messageActionsFacet, messageExtrasFacet, noticesFacet, panelsFacet, roomBannersFacet, screensFacet, sidePanelItemsFacet} from '@/app/extensionPoints'
import {messageHref, panelHref, screenHref} from '@/app/route'
import {Sheet} from '@/app/Sheet'
import type {Message, Reminder} from '@/chat/api'
import {messagePushState, subscribeToState} from '../messagePush'
import {onSubscriptionReplaced} from '../pushSubscription'
import {syncReminderPushes} from '../reminderPush'
import {QuoteWarning} from '../replies'
import {useAttempt} from '../useAttempt'
import './reminders.css'
import {TimeChoices} from './TimeChoices'
import {formatDue} from './times'
import {useReminded, useReminders} from './useReminders'

const PANEL = 'remind'
const SCREEN = 'reminders'

/** What it's about, leading there. */
const Reminded = ({reminder}: {reminder: Reminder}) => {
  const room = useChatData(chat => chat.room(reminder.roomId), [reminder.roomId])
  const message = useReminded(reminder)
  const from = message?.senderName ?? 'A message'
  return (
    <a className="reminded" href={messageHref(reminder.roomId, reminder.eventId)}>
      <b>{room && room.name !== from ? `${from} in ${room.name}` : from}</b>
      <span>{message?.state === 'gone' ? 'The message isn’t available any more' : message?.text || '…'}</span>
      {message?.trustIssue && <QuoteWarning issue={message.trustIssue} />}
    </a>
  )
}

const Actions = ({reminder, done}: {reminder: Reminder; done: string}) => {
  const chat = useChat()
  const [choosing, setChoosing] = useState(false)
  const {busy, error, attempt} = useAttempt()
  return (
    <>
      <span className="choices">
        <button className="chip" onClick={() => setChoosing(true)}>Change time</button>
        <button className="chip" disabled={busy} onClick={() => void attempt(() => chat.reminders.remove(reminder.id))}>{done}</button>
      </span>
      {error && <p className="error" role="alert">{error}</p>}
      {choosing && <Sheet label="Remind me" onClose={() => setChoosing(false)}>{close => <TimeChoices about={reminder} current={reminder} onDone={close} />}</Sheet>}
    </>
  )
}

/** The reminder that has been due the longest, until it's dealt with. */
const Due = () => {
  const {due, all} = useReminders()
  const [first] = due
  if (!first) return null
  return (
    <aside className="banner reminder-due" aria-label="Reminder" key={first.id}>
      <Reminded reminder={first} />
      <Actions reminder={first} done="Done" />
      {all!.length > 1 && <a className="all-reminders" href={screenHref(SCREEN)}>{due.length > 1 ? `${due.length - 1} more due` : 'All reminders'}</a>}
    </aside>
  )
}

const AllReminders = () => {
  const {all, now} = useReminders()
  if (!all) return <p className="quiet pad">Your reminders can’t be read yet. They need your recovery key, and a connection the first time.</p>
  if (!all.length) return <p className="quiet pad">No reminders. Hold a message and choose “Remind me”.</p>
  return (
    <ul className="reminders">
      {all.map(reminder => (
        <li key={reminder.id}>
          <Reminded reminder={reminder} />
          <time className={reminder.at <= now ? 'due' : undefined}>{formatDue(reminder.at, now)}</time>
          <Actions reminder={reminder} done={reminder.at <= now ? 'Done' : 'Remove'} />
        </li>
      ))}
    </ul>
  )
}

/** The way to all of them. Always there, so it's also what keeps the server up to date (reminderPush.ts). */
const Status = () => {
  const {all} = useReminders()
  const pushState = useSyncExternalStore(subscribeToState, messagePushState)
  // As text, because the list is a new one after every change to the chat.
  const planned = useChatData(chat => all && JSON.stringify(all.map(reminder => ({...reminder, roomName: chat.room(reminder.roomId)?.name}))), [all])
  useEffect(() => {
    if (planned === null) return
    const sync = () => void syncReminderPushes(JSON.parse(planned)).catch(e => console.warn('The server wasn’t told about all reminders', e))
    sync()
    addEventListener('online', sync)
    const stop = onSubscriptionReplaced(sync)
    return () => {
      removeEventListener('online', sync)
      stop()
    }
  }, [planned, pushState])
  if (!all?.length) return null
  return <div className="setting"><span>{all.length === 1 ? '1 reminder' : `${all.length} reminders`}</span><a className="chip" href={screenHref(SCREEN)}>Show</a></div>
}

const useReminderOf = (roomId: string, eventId: string | null) =>
  useChatData(chat => chat.reminders.list()?.find(reminder => reminder.roomId === roomId && reminder.eventId === eventId), [roomId, eventId])

const Remind = ({roomId, argument: eventId, onClose}: {roomId: string; argument: string | null; onClose: () => void}) => {
  const current = useReminderOf(roomId, eventId)
  return eventId && <TimeChoices about={{roomId, eventId}} current={current} onDone={onClose} />
}

/** On a message that has one. */
const Mark = ({message: {roomId, eventId}}: {message: Message}) => {
  const reminder = useReminderOf(roomId, eventId)
  return reminder && eventId ? <a className="reminder-mark" href={panelHref(roomId, PANEL, eventId)}>⏰ {formatDue(reminder.at, Date.now())}</a> : null
}

export const remindersFeature = [
  messageActionsFacet.of({
    id: 'remind', label: 'Remind me', applies: (message, chat) => chat.reminders.canRemind(message),
    run: ({roomId, eventId}) => { location.hash = panelHref(roomId, PANEL, eventId!) },
  }),
  panelsFacet.of({id: PANEL, title: 'Remind me', Component: Remind}),
  messageExtrasFacet.of({id: 'reminder', place: 'below', Component: Mark}),
  noticesFacet.of({id: 'reminder-due', Component: Due}),
  roomBannersFacet.of({id: 'reminder-due', Component: Due}),
  screensFacet.of({id: SCREEN, title: 'Reminders', Component: AllReminders}),
  sidePanelItemsFacet.of({id: 'reminders', Component: Status}),
]
