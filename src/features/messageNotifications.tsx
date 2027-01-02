import {useState, useSyncExternalStore} from 'react'
import {isSomebodyThere, watchAttendance} from '@/app/attendance'
import {useChat, useStill} from '@/app/context'
import {backgroundFacet, noticesFacet, settingsFacet, type BackgroundWork} from '@/app/extensionPoints'
import {openPlacesNow, watchOpenPlaces} from '@/app/openPlaces'
import {SettingsSection} from '@/app/SettingsSection'
import type {RoomSummary} from '@/chat/api'
import {
  clearReactions, clearReadNotifications, closeWhatSaysTooMuch, countAgain, declineMessagePush, keepMessagePushWorking, messagePushState, openKept, rememberRooms, showInNotifications, shownInNotifications, showOnlyCertain, showsOnlyCertain, showUnreadCount,
  subscribeToState, turnOnMessagePush, unreadPlaces, type Shown,
} from './messagePush'
import {createCounts} from './notificationCounts'
import {createLooks, settleLooks, type Looks} from './notificationLooks'
import {createPictureKeeper} from './notificationPictures'
import {PushFailure} from './PushFailure'
import {BLOCKED} from './pushTrouble'
import {LastTaps} from './notificationTaps'
import {MissingTexts} from './missingTexts'
import {LastPushes} from './lastPushes'
import {AboutReactions, keepReactionNotifications, turnOffNotifications} from './reactionNotifications'
import {rememberReminders} from './reminderPush'
import {useAttempt} from './useAttempt'
import './messageNotifications.css'

/** Changes come several times a second, and each try writes about all rooms. */
const TRY_AGAIN_MS = 10_000
/** When it looks again for what was read that nobody could tell of before. Each wait is twice the last, up to the longest. */
const [LOOK_AGAIN_MS, LONGEST_MS] = [1000, 5 * 60_000]
/** So long after a push, achat may not have heard of what it's about, also while somebody uses it. */
const HEARS_MS = 10_000
/** Names the rooms for the service worker, leaves their pictures and says how extensions want them to look, and takes down notifications for what has been read. */
const followRooms: BackgroundWork['start'] = (chat, points) => {
  let done: readonly RoomSummary[] | null = null
  /** The last try to leave them. One that failed is made again with the next change. */
  let last: {failedAt?: number} = {}
  const mayTryAgain = () => last.failedAt !== undefined && Date.now() - last.failedAt >= TRY_AGAIN_MS
  let unread: ReadonlySet<string> = new Set()
  let wasLive = false
  /** Since when achat has had all that the server knew by then. */
  let liveSince = Infinity
  /** What came before that, achat has surely heard of. Null while it can't tell, or nobody is there to have seen anything. */
  const heardUntil = () => (chat.live() && isSomebodyThere() ? Math.max(liveSince, Date.now() - HEARS_MS) : null)
  const pictures = createPictureKeeper(picture => chat.pictures.url(picture))
  const looksOf = createLooks(points)
  const countsOf = createCounts()
  /** What was said about how they look. */
  let said = ''
  /** The same, by the time what's left here about reminders last went by it. */
  let remindedBy = ''
  const reading = () => openPlacesNow() ?? []
  /** Also whenever something changes: one can come just before achat was on the screen. */
  const onOpened = () => {
    for (const roomId of new Set(reading().map(place => place.roomId))) clearReactions(roomId).catch(e => console.warn('Old notifications not cleared', e))
  }
  const readRooms = () => chat.rooms().map(room => ({
    ...room, unreadReactions: chat.reactionNotifications.isSettled(room.id) ? room.unreadReactions : null,
    threads: chat.threads.news(room.id).flatMap(({threadId, notifying}) => (notifying > 0 ? [threadId] : [])),
  }))
  let again: ReturnType<typeof setTimeout> | undefined
  /** No room changes when achat gets to know that something was read of which it knew nothing. */
  const takeDownRead = (rooms: ReturnType<typeof readRooms>, before: ReadonlySet<string>, wait = LOOK_AGAIN_MS) => {
    const until = heardUntil()
    const mine = lookAgain(wait)
    clearReadNotifications(rooms, chat.notifications.areRead, until === null ? before : undefined, until ?? undefined).then(isAgain => { if (!isAgain) clearTimeout(mine) })
      .catch(e => console.warn('Old notifications not cleared', e))
  }
  const lookAgain = (wait: number) => {
    clearTimeout(again)
    return again = setTimeout(() => {
      onOpened()
      // Without the server's answers, nobody can have read more. Nor does anything tell when they come again.
      takeDownRead(readRooms(), unread, Math.min(2 * wait, LONGEST_MS))
    }, wait)
  }
  /** What the service worker tells and asks (public/sw.js). */
  const onWorker = ({data, ports: [port]}: MessageEvent<{announced?: unknown; whereIs?: {roomId?: unknown; eventId?: unknown}} | null>) => {
    if (data?.announced === true) lookAgain(LOOK_AGAIN_MS) // not at once, when Chromium could forget it (docs/architecture.md)
    const {roomId, eventId} = data?.whereIs ?? {}
    if (!port || typeof roomId !== 'string' || typeof eventId !== 'string') return
    chat.threads.of(roomId, eventId).then(thread => { if (thread !== undefined) port.postMessage({thread}) }).catch(e => console.warn('Nobody can say where a message is', e))
  }
  const follow = () => {
    // A list that is still loading, or without what's new in threads, would clear every name and notification.
    const isLive = chat.live()
    if (messagePushState().kind !== 'on') {
      done = null
      remindedBy = '' // turning them off forgets those too
      pictures.forget()
    }
    if (!chat.ready() || !chat.threads.settled() || messagePushState().kind !== 'on' || (chat.rooms() === done && isLive === wasLive && !mayTryAgain())) return
    done = chat.rooms()
    if (isLive !== wasLive) liveSince = isLive ? Date.now() : Infinity
    wasLive = isLive
    const [these, looks, opened] = [done, looksOf(done), openKept()]
    const saying = said = JSON.stringify([...looks])
    const counts = new Map(isLive ? these.map(room => [room.id, countsOf(room, chat.threads.news(room.id))]) : [])
    const until = heardUntil()
    const mine: typeof last = last = {}
    rememberRooms(opened, chat.people.me, async before => {
      const kept = [...looks.values()].some(({unsaid}) => unsaid.length) ? await before() : {}
      return these.map(room => ({...room, counts: counts.get(room.id), ...settleLooks(looks.get(room.id)!, kept[room.id] as Looks | undefined)}))
    }).then(async known => {
      if (isLive) await countAgain(until, reading())
      if (done === these) void pictures.follow(known.map(room => ({...room, sign: room.look?.sign})), opened) // or there's newer to draw, or nothing any more
      await closeWhatSaysTooMuch(known)
      if (saying !== remindedBy) await rememberReminders()
      remindedBy = saying
    }).catch(e => {
      console.warn('Rooms not saved for notifications', e)
      mine.failedAt = Date.now()
    })
    const rooms = readRooms()
    const before = unread
    unread = unreadPlaces(rooms)
    onOpened()
    takeDownRead(rooms, before)
    // Until then the service worker knows better.
    if (isLive) showUnreadCount(rooms).catch(e => console.warn('The number of unread messages isn’t on the icon', e))
  }
  const followAnew = () => {
    done = null
    follow()
  }
  const onReturn = () => {
    if (!isSomebodyThere()) return
    pictures.retry()
    followAnew()
  }
  follow()
  const stopWatchingPlaces = watchOpenPlaces(onOpened)
  const stopWatching = watchAttendance(onReturn)
  navigator.serviceWorker?.addEventListener('message', onWorker)
  addEventListener('online', onReturn)
  const endings = [chat.subscribe(follow), subscribeToState(follow), points.subscribe(() => { if (done && (mayTryAgain() || JSON.stringify([...looksOf(done)]) !== said)) followAnew() })]
  return () => {
    stopWatchingPlaces()
    stopWatching()
    navigator.serviceWorker?.removeEventListener('message', onWorker)
    removeEventListener('online', onReturn)
    endings.forEach(end => end())
    clearTimeout(again)
    pictures.forget() // or it would go on getting them
  }
}

const useMessagePush = () => {
  const chat = useChat()
  const {notifications} = chat
  const state = useStill(useSyncExternalStore(subscribeToState, messagePushState))
  const {busy, failure, attempt} = useAttempt()
  return {
    state, busy, failure,
    turnOn: () => void attempt(() => turnOnMessagePush(notifications)),
    turnOff: () => void attempt(() => turnOffNotifications(chat)),
    show: (what: Shown) => void attempt(() => showInNotifications(notifications, what)),
    showCertain: (only: boolean) => void attempt(() => showOnlyCertain(only)),
  }
}

const TEXT = {
  on: 'Notifications are on. They also come while achat is closed.',
  off: 'Notifications are off.',
  blocked: BLOCKED,
  broken: 'Notifications stopped working on this device.',
  'needs-home-screen': 'To get notifications, add achat to your home screen (Share, then Add to Home Screen) and open it from there.',
}

/** Asks once, and says when they stopped, each until it's answered. */
const Notice = () => {
  const {state, busy, failure, turnOn, turnOff} = useMessagePush()
  const {kind} = state
  /** Someone turned them on here, and should see that it worked. */
  const [here, setHere] = useState(false)
  if (kind === 'on' && here)
    return <aside className="banner"><span role="status">{TEXT.on}</span><button className="chip" onClick={() => setHere(false)}>OK</button></aside>
  // Where it needs the home screen, the line about installing says so (install.tsx).
  if (kind === 'unsupported' || kind === 'needs-home-screen' || kind === 'on' || (kind === 'off' && state.asked)) return null
  return (
    <aside className="banner">
      <span>{kind === 'off' ? 'Get notified about new messages on this device, also while achat is closed?' : TEXT[kind]}</span>
      <span className="choices">
        {kind === 'off' ? <button className="chip" onClick={declineMessagePush}>Not now</button>
          : <button className="chip" disabled={busy} onClick={turnOff}>Turn off</button>}
        <button className="primary" disabled={busy} onClick={() => { setHere(true); turnOn() }}>{busy ? 'One moment…' : 'Turn on'}</button>
      </span>
      <PushFailure failure={failure} />
    </aside>
  )
}

const CHOICES: Record<Shown, string> = {message: 'Name and message', name: 'Only who and where', nothing: 'Only that something came'}

const WhatTheyShow = ({busy, choose, chooseCertain}: {busy: boolean; choose: (what: Shown) => void; chooseCertain: (only: boolean) => void}) => (
  <fieldset className="notification-choices" disabled={busy}>
    <legend>What they show</legend>
    {Object.entries(CHOICES).map(([what, label]) => (
      <label key={what}>
        <input type="radio" name="shown-in-notifications" checked={shownInNotifications() === what} onChange={() => choose(what as Shown)} />
        {label}
      </label>
    ))}
    <p className="quiet">Anyone who sees this device’s screen may read them, also while it’s locked.</p>
    {shownInNotifications() === 'message' && <>
      <label>
        <input type="checkbox" checked={showsOnlyCertain()} onChange={event => chooseCertain(event.target.checked)} />
        Show the text only if it’s certain who wrote it
      </label>
      <p className="quiet">Then chats from a bridge, such as Messenger, only say “New message”. Chats without encryption show it either way.</p>
    </>}
  </fieldset>
)

const Notifications = () => {
  const {state: {kind}, busy, failure, turnOn, turnOff, show, showCertain} = useMessagePush()
  if (kind === 'unsupported') return null
  return (
    <SettingsSection title="Notifications">
      <p>{TEXT[kind]}</p>
      {busy ? <p role="status">One moment…</p> : kind !== 'needs-home-screen' && (
        <span className="choices">
          {kind !== 'on' && <button className="secondary" onClick={turnOn}>Turn on</button>}
          {kind !== 'off' && <button className="secondary" onClick={turnOff}>Turn off</button>}
        </span>
      )}
      {kind === 'on' && <WhatTheyShow busy={busy} choose={show} chooseCertain={showCertain} />}
      <AboutReactions />
      {kind === 'on' && <><MissingTexts /><LastPushes /><LastTaps /></>}
      <PushFailure failure={failure} />
    </SettingsSection>
  )
}

export const messageNotificationsFeature = [
  backgroundFacet.of({id: 'keep-notifications-working', start: chat => keepMessagePushWorking(chat.notifications)}),
  backgroundFacet.of({id: 'keep-reaction-notifications', start: keepReactionNotifications}),
  backgroundFacet.of({fixed: true, id: 'notifications-follow-rooms', start: followRooms}),
  noticesFacet.of({id: 'ask-for-notifications', Component: Notice}),
  settingsFacet.of({id: 'notifications', Component: Notifications}),
]
