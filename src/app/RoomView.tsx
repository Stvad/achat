import {useEffect, useRef, type ReactNode} from 'react'
import {useRoomBeside} from './beside'
import {Boundary, Contributions} from './Boundary'
import {ThreadProvider, useChat, useChatData, useFacet, useJump} from './context'
import {Conversation} from './Conversation'
import {panelsFacet, roomActionsFacet, roomBannersFacet} from './extensionPoints'
import {Invitation} from './Invitation'
import {arrivedIn, messageIn, panelHref, roomListHref, threadHref} from './route'

/** A page over the conversation, with a button that goes back. */
const Over = ({title, className = '', leave = '‹', onBack, children}: {title: string | undefined; className?: string; leave?: string; onBack: () => void; children: ReactNode}) => (
  <section className={`panel ${className}`} aria-label={title}>
    <header className="bar">
      <button className="icon-button back" aria-label="Back to the conversation" onClick={onBack}>{leave}</button>
      <h2>{title ?? 'Nothing here'}</h2>
    </header>
    <Boundary fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}>{children}</Boundary>
  </section>
)

const PanelView = ({roomId, panel, argument, onBack}: {roomId: string; panel: string; argument: string | null; onBack: () => void}) => {
  const found = useFacet(panelsFacet).find(({id}) => id === panel)
  return <Over key={`${panel}/${argument}`} title={found?.title} onBack={onBack}>{found && <found.Component roomId={roomId} argument={argument} onClose={onBack} />}</Over>
}

/** Goes back from a thread or a panel, or to where that would have led if this is where someone came in. */
const useWayBack = (roomId: string, threadId: string | null, panel: string | null, argument: string | null) => {
  const address = panel ? panelHref(roomId, panel, argument ?? undefined, threadId) : threadHref(roomId, threadId)
  /** What was shown in this room, as far as going back leads through it. */
  const trail = useRef<{address: string; threadId: string | null}[]>([])
  useEffect(() => {
    const before = trail.current.findIndex(place => place.address === address)
    trail.current = before < 0 ? [...trail.current, {address, threadId}] : trail.current.slice(0, before + 1)
  }, [address, threadId])
  const leaveTo = (to: string, isBefore: boolean) => (isBefore ? history.back() : location.replace(to))
  return {
    fromPanel: () => {
      const to = threadHref(roomId, threadId)
      leaveTo(to, trail.current.some(place => place.address === to))
    },
    /** To the room, or to a list of threads. Not to another thread that was open beside it. */
    fromThread: () => leaveTo(threadHref(roomId, null), trail.current.findLast(place => place.threadId !== threadId)?.threadId === null),
  }
}

export const RoomView = ({roomId, threadId, panel, argument}: {roomId: string; threadId: string | null; panel: string | null; argument: string | null}) => {
  const chat = useChat()
  const roomActions = useFacet(roomActionsFacet)
  const banners = useFacet(roomBannersFacet)
  const about = useFacet(panelsFacet).findLast(({aboutRoom}) => aboutRoom)
  const room = useChatData(c => c.room(roomId), [roomId])
  const jump = useJump()
  const [asked, arrived] = [messageIn({panel, argument}), arrivedIn({panel, argument})]
  useEffect(() => {
    if (asked) return void jump(roomId, asked, {replace: true})
    if (!arrived) return
    let left = false
    void chat.threads.of(roomId, arrived).then(thread => left || location.replace(threadHref(roomId, thread)))
    return () => { left = true }
  }, [chat, jump, roomId, asked, arrived])
  const leadsOn = asked !== null || arrived !== null
  const way = useWayBack(roomId, threadId, leadsOn ? null : panel, leadsOn ? null : argument)
  const beside = useRoomBeside()
  if (!room) return <p className="quiet pad">You’re not in this room, or it hasn’t loaded yet. <a href={roomListHref}>All rooms</a></p>
  // The conversation has to know where to open before it does.
  if (leadsOn) return <p className="toast waiting" role="status">Loading messages…</p>
  const panelView = panel && <PanelView roomId={roomId} panel={panel} argument={argument} onBack={way.fromPanel} />
  return (
    <div className="room" data-beside={(beside && threadId !== null) || undefined}>
      <section className="conversation">
        <header className="bar">
          <a href={roomListHref} className="icon-button back" aria-label="Back to rooms">‹</a>
          <h2>{about && !room.invited ? <a href={panelHref(roomId, about.id)}>{room.name}</a> : room.name}</h2>
          <span className="quiet">{room.encrypted === null ? '' : room.encrypted ? 'Encrypted' : 'Not encrypted'}</span>
          <Contributions items={roomActions} props={{roomId}} />
        </header>
        <div className="room-banners"><Contributions items={banners} props={{roomId}} /></div>
        {room.invited ? <Invitation room={room} /> : <Conversation roomId={roomId} covered={!!panel || (threadId !== null && !beside)} textBox={threadId === null || beside} />}
      </section>
      {threadId === null ? panelView : (
        <ThreadProvider key={threadId} roomId={roomId} threadId={threadId}>
          <Over title="Thread" className="thread" leave={beside ? '×' : '‹'} onBack={way.fromThread}><Conversation roomId={roomId} covered={!!panel} /></Over>
          {panelView}
        </ThreadProvider>
      )}
    </div>
  )
}
