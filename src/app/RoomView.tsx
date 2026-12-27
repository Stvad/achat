import {useEffect, type ReactNode} from 'react'
import {useRoomBeside} from './beside'
import {Boundary, Contributions} from './Boundary'
import {ThreadProvider, useChat, useChatData, useExtensions, useFacet, useJump} from './context'
import {Conversation} from './Conversation'
import {panelsFacet, roomActionsFacet, roomBannersFacet} from './extensionPoints'
import {Invitation} from './Invitation'
import {plainName, TrustSign} from './TrustSign'
import {arrivedIn, goInstead, messageIn, panelHref, roomListHref, routeBefore, threadHref} from './route'

/** A page over the conversation, with a button that goes back. `of` says which conversation, where that isn't on the screen. */
const Over = ({title, of, className = '', leave = '‹', onBack, children}: {title: string | undefined; of?: string | false; className?: string; leave?: string; onBack: () => void; children: ReactNode}) => (
  <section className={`panel ${className}`} aria-label={title}>
    <header className="bar">
      <button className="icon-button back" aria-label="Back to the conversation" onClick={onBack}>{leave}</button>
      <h2>{title ?? 'Nothing here'}{of && <small className="quiet">{of}</small>}</h2>
    </header>
    <Boundary fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}>{children}</Boundary>
  </section>
)

const PanelView = ({roomId, panel, argument, onBack}: {roomId: string; panel: string; argument: string | null; onBack: () => void}) => {
  const found = useFacet(panelsFacet).find(({id}) => id === panel)
  return <Over key={`${panel}/${argument}`} title={found?.title} onBack={onBack}>{found && <found.Component roomId={roomId} argument={argument} onClose={onBack} />}</Over>
}

/** Goes back from a panel or a thread, or to what's under it if this is where someone came in. */
const wayBack = (roomId: string, threadId: string | null) => {
  const leaveTo = (to: string, isBefore: boolean) => (isBefore ? history.back() : goInstead(to))
  return {
    fromPanel: () => {
      const before = routeBefore()
      leaveTo(threadHref(roomId, threadId), before.roomId === roomId && before.threadId === threadId && before.panel === null)
    },
    /** To the room, or to a list of threads. Not to another thread that was open beside it. */
    fromThread: () => {
      const before = routeBefore()
      leaveTo(threadHref(roomId, null), before.roomId === roomId && before.threadId === null)
    },
  }
}

export const RoomView = ({roomId, threadId, panel, argument}: {roomId: string; threadId: string | null; panel: string | null; argument: string | null}) => {
  const chat = useChat()
  const roomActions = useFacet(roomActionsFacet)
  const banners = useFacet(roomBannersFacet)
  const about = useFacet(panelsFacet).findLast(({aboutRoom}) => aboutRoom)
  const room = useChatData(c => c.room(roomId), [roomId])
  const extensions = useExtensions()
  useEffect(() => chat.roomExtensions.open(roomId), [chat, roomId])
  const carried = useChatData(c => c.roomExtensions.list(roomId), [roomId])
  const isWithPerson = useChatData(c => !!room?.personId && c.identities.isAloneWith(roomId, room.personId), [roomId, room?.personId])
  // Not for an invitation, where nobody can be written to yet.
  const isIn = !!room && !room.invited
  useEffect(() => (isIn ? chat.identities.watch(roomId) : undefined), [chat, roomId, isIn])
  useEffect(() => extensions.follow(roomId, carried), [extensions, roomId, carried])
  const jump = useJump()
  const [asked, arrived] = [messageIn({panel, argument}), arrivedIn({panel, argument})]
  useEffect(() => {
    if (asked) return void jump(roomId, asked, {replace: true})
    if (!arrived) return
    let left = false
    void chat.threads.of(roomId, arrived).then(thread => left || goInstead(threadHref(roomId, thread)))
    return () => { left = true }
  }, [chat, jump, roomId, asked, arrived])
  const leadsOn = asked !== null || arrived !== null
  const way = wayBack(roomId, threadId)
  const beside = useRoomBeside()
  const isUnder = threadId !== null && !beside
  if (!room) return <p className="quiet pad">You’re not in this room, or it hasn’t loaded yet. <a href={roomListHref}>All rooms</a></p>
  const panelView = panel && !leadsOn && <PanelView roomId={roomId} panel={panel} argument={argument} onBack={way.fromPanel} />
  const roomBanners = <div className="room-banners"><Contributions items={banners} props={{roomId}} /></div>
  return (
    <div className="room" data-beside={(beside && threadId !== null) || undefined}>
      <section className="conversation" inert={isUnder}>
        <header className="bar">
          <a href={roomListHref} className="icon-button back" aria-label="Back to rooms">‹</a>
          <h2>{about && !room.invited ? <a href={panelHref(roomId, about.id)}>{plainName(room.name)}</a> : plainName(room.name)}</h2>
          {room.personId && isWithPerson && <TrustSign personId={room.personId} link />}
          <span className="quiet">{room.encrypted === null ? '' : room.encrypted ? 'Encrypted' : 'Not encrypted'}</span>
          <Contributions items={roomActions} props={{roomId}} />
        </header>
        {roomBanners}
        {/* The conversation has to know where to open before it does. */}
        {room.invited ? <Invitation room={room} /> : leadsOn ? <div className="timeline-frame"><p className="toast waiting" role="status">Loading messages…</p></div>
          : <Conversation roomId={roomId} covered={!!panel || isUnder} textBox={!isUnder} />}
      </section>
      {threadId === null ? panelView : (
        <ThreadProvider key={threadId} roomId={roomId} threadId={threadId}>
          <Over title="Thread" of={isUnder && room.name} className="thread" leave={beside ? '×' : '‹'} onBack={way.fromThread}>
            {isUnder && roomBanners}
            <Conversation roomId={roomId} covered={!!panel} />
          </Over>
          {panelView}
        </ThreadProvider>
      )}
    </div>
  )
}
