import type {ChatApi} from '@/chat/api'
import {messagePushState, subscribeToState} from '../messagePush'
import {syncReminderPushes, type PlannedReminders} from '../reminderPush'

/** Null while they can't be read, or may be outdated: that would take down notifications of reminders that this device hasn't heard of yet. As text, to tell whether anything has changed. */
const plan = (chat: ChatApi): string | null => {
  if (chat.reminders.isCopy()) return null
  const all = chat.reminders.list()
  const version = chat.reminders.version()
  return all && JSON.stringify(version && {
    ...version, reminders: all.map(({id, at, roomId, eventId, senderName, text, trustIssue}) => ({id, at, roomId, eventId, roomName: chat.room(roomId)?.name, senderName, text, trustIssue})),
  } satisfies PlannedReminders | null)
}

/** Has the server ring at the right times (reminderPush.ts), for as long as someone is signed in. */
export const keepServerInformed = (chat: ChatApi): (() => void) => {
  let planned: string | null = null
  let push = messagePushState()
  const sync = () => {
    if (planned === null) return
    void syncReminderPushes(JSON.parse(planned), chat.notifications, chat.people.me).catch(e => console.warn('The server wasn’t told about the reminders', e))
    // So that this device rings for the very first one too, even if that's set on another.
    if (planned === 'null' && push.kind === 'on') void chat.reminders.prepare().catch(e => console.warn('No list for reminders could be made', e))
  }
  const follow = () => {
    const [nextPlan, nextPush] = [plan(chat), messagePushState()]
    if (nextPlan === planned && nextPush === push) return
    ;[planned, push] = [nextPlan, nextPush]
    sync()
  }
  // In case it didn't work before.
  const onReturn = () => { if (document.visibilityState === 'visible') sync() }
  follow()
  addEventListener('online', sync)
  document.addEventListener('visibilitychange', onReturn)
  const endings = [chat.subscribe(follow), subscribeToState(follow)]
  return () => {
    endings.forEach(end => end())
    removeEventListener('online', sync)
    document.removeEventListener('visibilitychange', onReturn)
  }
}
