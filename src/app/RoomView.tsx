import {useEffect, useRef, type ReactNode} from 'react'
import {Boundary, Contributions} from './Boundary'
import {ThreadProvider, useChatData, useFacet, useJump} from './context'
import {Conversation} from './Conversation'
import {panelsFacet, roomActionsFacet, roomBannersFacet} from './extensionPoints'
import {Invitation} from './Invitation'
import {messageIn, panelHref, threadHref} from './route'

/** A page over the conversation, with a button that goes back. */
const Over = ({title, onBack, children}: {title: string | undefined; onBack: () => void; children: ReactNode}) => (
  <section className="panel" aria-label={title}>
    <header className="bar">
      <button className="icon-button back" aria-label="Back to the conversation" onClick={onBack}>‹</button>
      <h2>{title ?? 'Nothing here'}</h2>
    </header>
    <Boundary fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}>{children}</Boundary>
  </section>
)

const PanelView = ({roomId, panel, argument, onBack}: {roomId: string; panel: string; argument: string | null; onBack: () => void}) => {
  const found = useFacet(panelsFacet).find(({id}) => id === panel)
  return <Over key={`${panel}/${argument}`} title={found?.title} onBack={onBack}>{found && <found.Component roomId={roomId} argument={argument} onClose={onBack} />}</Over>
}

export const RoomView = ({roomId, threadId, panel, argument}: {roomId: string; threadId: string | null; panel: string | null; argument: string | null}) => {
  const roomActions = useFacet(roomActionsFacet)
  const banners = useFacet(roomBannersFacet)
  const about = useFacet(panelsFacet).findLast(({aboutRoom}) => aboutRoom)
  const room = useChatData(c => c.room(roomId), [roomId])
  const jump = useJump()
  const messageAsked = messageIn({panel, argument})
  useEffect(() => {
    if (messageAsked) jump(roomId, messageAsked, {replace: true})
  }, [jump, roomId, messageAsked])
  /** Addresses in this room that were shown with nothing over them, so that they come earlier in the history. */
  const shown = useRef(new Set<string>())
  const conversation = threadHref(roomId, threadId)
  useEffect(() => {
    if (!panel) shown.current.add(conversation)
  }, [panel, conversation])
  const backTo = (address: string) => (shown.current.has(address) ? history.back() : location.replace(address))
  if (!room) return <p className="quiet pad">You’re not in this room, or it hasn’t loaded yet. <a href="#/">All rooms</a></p>
  if (messageAsked) return null // for a moment: the conversation has to know where to open before it does
  const panelView = panel && <PanelView roomId={roomId} panel={panel} argument={argument} onBack={() => backTo(conversation)} />
  return (
    <>
      <header className="bar">
        <a href="#/" className="icon-button back" aria-label="Back to rooms">‹</a>
        <h2>{about && !room.invited ? <a href={panelHref(roomId, about.id)}>{room.name}</a> : room.name}</h2>
        <span className="quiet">{room.encrypted === null ? '' : room.encrypted ? 'Encrypted' : 'Not encrypted'}</span>
        <Contributions items={roomActions} props={{roomId}} />
      </header>
      <div className="room-banners"><Contributions items={banners} props={{roomId}} /></div>
      {room.invited ? <Invitation room={room} /> : <Conversation roomId={roomId} covered={!!threadId || !!panel} textBox={!threadId} />}
      {threadId === null ? panelView : (
        <ThreadProvider key={threadId} roomId={roomId} threadId={threadId}>
          <Over title="Thread" onBack={() => backTo(threadHref(roomId, null))}><Conversation roomId={roomId} covered={!!panel} /></Over>
          {panelView}
        </ThreadProvider>
      )}
    </>
  )
}
