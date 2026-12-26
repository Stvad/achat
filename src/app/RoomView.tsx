import {useEffect, useState} from 'react'
import {Boundary, Contributions} from './Boundary'
import {useChatData, useFacet, useJump} from './context'
import {Conversation} from './Conversation'
import {panelsFacet, roomActionsFacet, roomBannersFacet} from './extensionPoints'
import {Invitation} from './Invitation'
import {messageIn, panelHref, roomHref} from './route'

const PanelView = ({roomId, panel, argument, onBack}: {roomId: string; panel: string; argument: string | null; onBack: () => void}) => {
  const found = useFacet(panelsFacet).find(({id}) => id === panel)
  return (
    <section className="panel" aria-label={found?.title}>
      <header className="bar">
        <button className="icon-button back" aria-label="Back to the conversation" onClick={onBack}>‹</button>
        <h2>{found?.title ?? 'Nothing here'}</h2>
      </header>
      <Boundary key={`${panel}/${argument}`} fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}>
        {found && <found.Component roomId={roomId} argument={argument} onClose={onBack} />}
      </Boundary>
    </section>
  )
}

export const RoomView = ({roomId, panel, argument}: {roomId: string; panel: string | null; argument: string | null}) => {
  const roomActions = useFacet(roomActionsFacet)
  const banners = useFacet(roomBannersFacet)
  const panels = useFacet(panelsFacet)
  const about = panels.findLast(({aboutRoom}) => aboutRoom)
  const over = panel === null ? null : panels.find(({id}) => id === panel)?.hasTextBox ? 'conversation' : 'panel'
  const room = useChatData(c => c.room(roomId), [roomId])
  const jump = useJump()
  const messageAsked = messageIn({panel, argument})
  useEffect(() => {
    if (messageAsked) jump(roomId, messageAsked, {replace: true})
  }, [jump, roomId, messageAsked])
  /** Whether the entry before this one in the history is the room itself. */
  const [cameFromRoom, setCameFromRoom] = useState(!panel)
  useEffect(() => {
    if (!panel) setCameFromRoom(true)
  }, [panel])
  const closePanel = () => (cameFromRoom ? history.back() : location.replace(roomHref(roomId)))
  if (!room) return <p className="quiet pad">You’re not in this room, or it hasn’t loaded yet. <a href="#/">All rooms</a></p>
  if (messageAsked) return null // for a moment: the conversation has to know where to open before it does
  return (
    <>
      <header className="bar">
        <a href="#/" className="icon-button back" aria-label="Back to rooms">‹</a>
        <h2>{about && !room.invited ? <a href={panelHref(roomId, about.id)}>{room.name}</a> : room.name}</h2>
        <span className="quiet">{room.encrypted === null ? '' : room.encrypted ? 'Encrypted' : 'Not encrypted'}</span>
        <Contributions items={roomActions} props={{roomId}} />
      </header>
      <div className="room-banners"><Contributions items={banners} props={{roomId}} /></div>
      {room.invited ? <Invitation room={room} /> : <Conversation roomId={roomId} under={over} />}
      {panel && <PanelView roomId={roomId} panel={panel} argument={argument} onBack={closePanel} />}
    </>
  )
}
