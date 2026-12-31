import {useState} from 'react'
import {useChat, useChatData, useStill} from '@/app/context'
import {actionsFacet, backgroundFacet, messageExtrasFacet, noticesFacet, panelsFacet, roomBannersFacet, screensFacet, settingsFacet} from '@/app/extensionPoints'
import {QuoteWarning} from '@/app/QuoteWarning'
import {messageHref, panelHref, screenHref} from '@/app/route'
import {SettingsSection} from '@/app/SettingsSection'
import {Sheet} from '@/app/Sheet'
import {useToday} from '@/app/When'
import {useSettled} from '@/app/settled'
import type {Message, Reminder} from '@/chat/api'
import {KeptPicture} from '../media/TinyPicture'
import {useAttempt} from '../useAttempt'
import {keepServerInformed} from './keepServerInformed'
import './reminders.css'
import {TimeChoices} from './TimeChoices'
import {formatDue} from './times'
import {useReminders} from './useReminders'

const PANEL = 'remind'
const SCREEN = 'reminders'

/** What it's about, leading there. `isHere` in its own chat. */
const Reminded = ({reminder: {roomId, eventId, senderName, text, picture, trustIssue}, isHere = false}: {reminder: Reminder; isHere?: boolean}) => {
  const room = useChatData(chat => chat.room(roomId), [roomId])
  return (
    <a className="reminded" href={messageHref(roomId, eventId)}>
      <b>{!isHere && room && room.name !== senderName ? `${senderName} in ${room.name}` : senderName}</b>
      <span>{text || 'A message that can’t be shown here'}</span>
      {trustIssue && <QuoteWarning issue={trustIssue} />}
      {picture && <KeptPicture picture={picture} />}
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
      {choosing && <Sheet label="Remind me" onClose={() => setChoosing(false)}>{close => <TimeChoices eventId={reminder.eventId} current={reminder} onPick={at => chat.reminders.move(reminder.id, at)} onDone={close} />}</Sheet>}
    </>
  )
}

/** The reminder that has been due the longest, until it's dealt with. In a chat only one about that chat: it covers the conversation. */
const Due = ({roomId}: {roomId?: string}) => {
  const {due: everywhere, all} = useReminders()
  const due = roomId === undefined ? everywhere : everywhere.filter(reminder => reminder.roomId === roomId)
  const [first] = due
  if (!first) return null
  return (
    <aside className="banner reminder-due" aria-label="Reminder" key={first.id}>
      <Reminded reminder={first} isHere={roomId !== undefined} />
      <Actions reminder={first} done="Done" />
      {all!.length > 1 && <a className="all-reminders" href={screenHref(SCREEN)}>{due.length > 1 ? `${due.length - 1} more due` : 'All reminders'}</a>}
    </aside>
  )
}

const AllReminders = () => {
  const {all, now} = useReminders()
  const settled = useSettled<HTMLUListElement>()
  if (!all) return <p className="quiet pad">Your reminders can’t be read yet. They need your recovery key, and a connection the first time.</p>
  if (!all.length) return <p className="quiet pad">No reminders. Hold a message and choose “Remind me”.</p>
  return (
    <ul className="reminders" {...settled}>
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

/** The way to all of them. */
const Status = () => {
  const count = useStill(useReminders().all?.length)
  if (!count) return null
  return (
    <SettingsSection title="Reminders">
      <p>{count === 1 ? '1 reminder' : `${count} reminders`}</p>
      <a className="chip" href={screenHref(SCREEN)}>Show</a>
    </SettingsSection>
  )
}

const useReminderOf = (roomId: string, eventId: string | null) =>
  useChatData(chat => chat.reminders.list()?.find(reminder => reminder.roomId === roomId && reminder.eventId === eventId), [roomId, eventId])

const Remind = ({roomId, argument: eventId, onClose}: {roomId: string; argument: string | null; onClose: () => void}) => {
  const current = useReminderOf(roomId, eventId)
  const message = useChatData(chat => chat.messages(roomId).find(one => one.eventId === eventId), [roomId, eventId])
  const chat = useChat()
  if (!eventId || (!current && !message)) return <p className="quiet pad">That message hasn’t loaded. Go back to it and try again.</p>
  return <TimeChoices eventId={eventId} current={current} onDone={onClose} onPick={at => (current ? chat.reminders.move(current.id, at) : chat.reminders.set(message!, at))} />
}

/** On a message that has one. */
const Mark = ({message: {roomId, eventId, threadId}}: {message: Message}) => {
  const reminder = useReminderOf(roomId, eventId)
  const today = useToday()
  return reminder && eventId ? <a className="reminder-mark" href={panelHref(roomId, PANEL, eventId, threadId)}>⏰ {formatDue(reminder.at, today)}</a> : null
}

export const remindersFeature = [
  actionsFacet.of({
    about: 'message', id: 'remind', after: 'copy-link', label: 'Remind me', keys: 'm', applies: ({message, chat}) => chat.reminders.canRemind(message),
    run: ({message: {roomId, eventId, threadId}}) => { location.hash = panelHref(roomId, PANEL, eventId!, threadId) },
  }),
  panelsFacet.of({id: PANEL, title: 'Remind me', Component: Remind}),
  messageExtrasFacet.of({id: 'reminder', place: 'below', Component: Mark}),
  noticesFacet.of({fixed: true, id: 'reminder-due', Component: Due}),
  roomBannersFacet.of({fixed: true, id: 'reminder-due', Component: Due}),
  actionsFacet.of({about: 'app', id: 'reminders', label: 'Reminders', run: ({open}) => open(screenHref(SCREEN))}),
  screensFacet.of({fixed: true, id: SCREEN, title: 'Reminders', Component: AllReminders}),
  settingsFacet.of({id: 'reminders', Component: Status}),
  backgroundFacet.of({id: 'keep-reminders-ringing', start: keepServerInformed}),
]
