// On iPhones and iPads: asks whether somebody has tapped a notification that has gone, and leads there (wayFromTap.ts).
import {useSyncExternalStore} from 'react'
import {useChat} from '@/app/context'
import {backgroundFacet, noticesFacet, roomBannersFacet} from '@/app/extensionPoints'
import {useRoute} from '@/app/route'
import {messagePushState, openKept} from './messagePush'
import {NotificationNotes} from './notificationNotes'
import {isApple} from './pushTrouble'
import {ask, askedAbout, followWaysFromTaps, goThere, isWorthAsking, subscribeToAsked, type Front} from './wayFromTap'
import './askAboutTap.css'

const Question = () => {
  const chat = useChat()
  useRoute() // once somebody is there, it's over
  const one = useSyncExternalStore(subscribeToAsked, askedAbout)
  if (!one || !isWorthAsking(one, chat)) return null
  const room = chat.rooms().find(({id}) => id === one.roomId)
  return (
    <aside className="banner">
      <span role="status">Did you tap a notification from {room?.name}?</span>
      <span className="choices">
        <button className="chip" onClick={() => ask(null)}>No</button>
        <button className="primary" onClick={() => goThere(one)}>Open chat</button>
      </span>
    </aside>
  )
}
/** Above the list, and in a conversation only where that covers the list (askAboutTap.css). */
const InRoom = () => <div className="ask-about-tap"><Question /></div>

const DID: Record<Front['did'], string> = {'was there': 'the chat was open already', went: 'achat went to the chat', asked: 'achat asked about the chat', nothing: 'none had gone'}
const outcomeOf = ({did, gone, there}: Front) => `${DID[did]}${gone ? `, ${gone} gone` : ''}, ${there} still there`
const detailsOf = ({moved, ago}: Front) => [
  moved === undefined ? 'After a start' : moved ? 'The address had changed' : 'The address was the same as before',
  ago !== undefined && `The last one that’s gone was shown ${Math.round(ago / 1000)} s before`,
].filter(Boolean).join('. ')
const readFronts = async () => ({notes: await (await openKept()).match('/fronts').then(kept => kept?.json()) as Front[] | undefined ?? []})
/** Elsewhere, `LastTaps` says what came of a tap. */
export const LastFronts = () => (isApple()
  ? <NotificationNotes title="Last times achat came to the front" about="If a tap on a notification didn’t lead to its chat, this can help to find out why." read={readFronts} outcomeOf={outcomeOf} detailsOf={detailsOf} />
  : null)

export const askAboutTapFeature = [
  backgroundFacet.of({id: 'ways-from-taps', start: () => (isApple() && messagePushState().kind !== 'unsupported' ? followWaysFromTaps() : () => {})}),
  noticesFacet.of({id: 'ask-about-tap', Component: Question}),
  roomBannersFacet.of({id: 'ask-about-tap', Component: InRoom}),
]
