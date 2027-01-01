// When the last messages were announced to this device, as the service worker noted it (public/sw/pushes.js).
import {NotificationNotes, seconds, type Note} from './notificationNotes'
import {openKept} from './messagePush'
import {aboutNotesKeeper} from './notesKeeper'

/** In milliseconds. */
interface Push extends Note {
  /** How long it was on its way, by two clocks. Missing if our server didn't say when it sent it. */
  late?: number
  /** After how long the notification was there. Missing if it never was, or the service worker was ended before. */
  shown?: number
  /** That conversation was open in front of somebody, and the browser needs no notification then. */
  wasOpen?: boolean
}
const readPushes = async () => ({notes: await (await openKept()).match('/pushes').then(all => all?.json() as Promise<Push[]> | undefined) ?? []})
const outcomeOf = ({late, shown, wasOpen}: Push) =>
  `${late === undefined ? 'came' : `came ${seconds(late)} after it was sent`}, ${wasOpen ? 'and wasn’t shown because that chat was open' : shown === undefined ? 'and wasn’t shown' : `shown after ${seconds(shown)}`}`

export const LastPushes = () => (
  <NotificationNotes title="Last messages announced here" about="If a notification comes late or lacks a message, this says whether this device heard of it." read={readPushes} aboutKeeper={aboutNotesKeeper} outcomeOf={outcomeOf} detailsOf={() => ''} />
)
