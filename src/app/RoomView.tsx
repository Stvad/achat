import {useEffect, useLayoutEffect, useState, type ReactNode, type RefObject} from 'react'
import type {ChatApi} from '@/chat/api'
import {BackToRooms} from './BackToRooms'
import {useRoomBeside} from './beside'
import {Boundary, Contributions} from './Boundary'
import {AroundProvider, composersOf, ThreadProvider, useChat, useChatData, useExtensions, useFacet, useJump} from './context'
import {Conversation} from './Conversation'
import {panelsFacet, roomActionsFacet, roomBannersFacet, roomLinesFacet, threadActionsFacet, type Panel} from './extensionPoints'
import {Invitation} from './Invitation'
import {wayBack} from './leave'
import {NotEncrypted} from './NotEncrypted'
import {plainName, TrustSign} from './TrustSign'
import {arrivedIn, goInstead, hasComeBack, isToWrite, leadsOn, messageIn, panelHref, readRoute, roomListHref, saysWhere, threadHref} from './route'
import {useSettled} from './settled'
import {closeSheets} from './Sheet'
import {focusAt, leaveRoomBox, useKeyboardFocus} from './shortcuts/focus'
import {hasColours, useTheme} from './theme'

/** A page can take the focus as it's drawn, such as a search. One that came back with the conversation gives it back. */
const useNoFocusIfBack = (section: RefObject<HTMLElement | null>) => {
  const [before] = useState(() => document.activeElement)
  useLayoutEffect(() => {
    const now = document.activeElement
    if (!hasComeBack() || !(now instanceof HTMLElement) || !section.current?.contains(now)) return
    now.blur()
    if (before instanceof HTMLElement) before.focus({preventScroll: true})
  }, [section, before])
}

/** A page over the conversation or beside it, with a button that goes back. `of` says which conversation, where that isn't on the screen. */
const Over = ({title, of, warning, actions, className = '', panel, under, isCovered = false, leave = '‹', onBack, children}: {title: string | undefined; of?: string | false; warning?: ReactNode; actions?: ReactNode; className?: string; panel?: string; under?: Panel; isCovered?: boolean; leave?: string; onBack: () => void; children: ReactNode}) => {
  const section = useKeyboardFocus(isCovered)
  useNoFocusIfBack(section)
  return (
    <section className={`panel ${className}`} aria-label={title} data-panel={panel} data-under={under?.id} inert={isCovered} ref={section}>
      <header className="bar">
        <button className="icon-button back" aria-label={`Back to ${under ? under.title : 'the conversation'}`} onClick={onBack}>{leave}</button>
        <h2>{title ?? 'Nothing here'}{of && <small className="quiet">{of}</small>}</h2>
        {warning}
        {actions}
      </header>
      <Boundary fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}>{children}</Boundary>
    </section>
  )
}

const PanelView = ({roomId, id, found, under, beside, argument, onBack}: {roomId: string; id: string; found: Panel | undefined; under: Panel | undefined; beside: boolean; argument: string | null; onBack: () => void}) => (
  <Over key={`${id}/${argument}`} panel={id} under={under} title={found?.title} className={beside ? 'beside' : ''} leave={beside ? '×' : '‹'} onBack={onBack}>{found && <found.Component roomId={roomId} argument={argument} onClose={onBack} />}</Over>
)

/** Whoever leaves a room or a thread doesn't wait for the message to answer any more, and finds what was there before. A thread that opens beside
 *  its room leaves that where it is. Not in the text box, which isn't always drawn. */
const useAnswerUntilLeft = (chat: ChatApi, roomId: string, threadId: string | null, isThere: boolean) => useEffect(() => {
  if (!isThere) return
  const composers = threadId === null ? composersOf(chat) : composersOf(chat).in(threadId)
  return () => { if (composers.read(roomId).answers !== null) composers.finish(roomId) }
}, [chat, roomId, threadId, isThere])

export const RoomView = ({roomId, around, threadId, panel, argument}: {roomId: string; around: string | null; threadId: string | null; panel: string | null; argument: string | null}) => {
  const chat = useChat()
  const roomActions = useFacet(roomActionsFacet)
  const threadActions = useFacet(threadActionsFacet)
  const banners = useFacet(roomBannersFacet)
  const lines = useFacet(roomLinesFacet)
  const settled = useSettled<HTMLDivElement>()
  const panels = useFacet(panelsFacet)
  const about = panels.findLast(({aboutRoom}) => aboutRoom)
  const room = useChatData(c => c.room(roomId), [roomId])
  const extensions = useExtensions()
  const theme = useTheme()
  useEffect(() => chat.roomExtensions.open(roomId), [chat, roomId])
  const carried = useChatData(c => c.roomExtensions.list(roomId), [roomId])
  const isWithPerson = useChatData(c => !!room?.personId && c.identities.isAloneWith(roomId, room.personId), [roomId, room?.personId])
  // Not for an invitation, where nobody can be written to yet.
  const isIn = !!room && !room.invited
  useEffect(() => (isIn ? chat.identities.watch(roomId) : undefined), [chat, roomId, isIn])
  useEffect(() => extensions.follow(roomId, carried), [extensions, roomId, carried])
  const jump = useJump()
  const [asked, arrived, toWrite] = [messageIn({panel, argument}), arrivedIn({panel, argument}), isToWrite({panel})]
  useEffect(() => {
    if (asked) return void jump(roomId, asked, {replace: true})
    if (!arrived && !toWrite) return
    let left = false
    const eventId = arrived ?? argument
    const goOn = (thread: string | null | undefined) => {
      if (left) return
      const [from, to] = [location.hash, threadHref(roomId, thread ?? null)]
      goInstead(to)
      if (toWrite && thread !== undefined) { // or what's meant for a thread could be written to the whole room
        const composers = composersOf(chat)
        if (eventId) (thread === null ? composers : composers.in(thread)).answer(roomId, eventId) // before the cursor is there
        closeSheets()
        focusAt(readRoute(to), readRoute(from))
      } else if (thread) {
        closeSheets('.conversation') // or the browser gives the cursor back to the room's text box after them
        leaveRoomBox()
      }
    }
    void (eventId && !saysWhere({panel, threadId}) ? chat.threads.of(roomId, eventId) : Promise.resolve(threadId)).then(goOn)
    return () => { left = true }
  }, [chat, jump, roomId, threadId, panel, argument, asked, arrived, toWrite])
  const beside = useRoomBeside()
  const isUnder = threadId !== null && !beside
  useAnswerUntilLeft(chat, roomId, null, !isUnder)
  useAnswerUntilLeft(chat, roomId, threadId, threadId !== null)
  const isPassing = leadsOn({panel, argument})
  const way = wayBack(roomId, threadId, around)
  if (!room) return <p className="quiet pad">You’re not in this room, or it hasn’t loaded yet. <a href={roomListHref}>All rooms</a></p>
  const aboutFrom = (thread: string | null) => (about && !room.invited ? panelHref(roomId, about.id, undefined, thread) : undefined)
  const found = panels.find(({id}) => id === panel)
  // Not one that's under another itself: two that name each other could never be closed.
  const under = panels.find(one => one.id === found?.under && !one.under)
  const isPanelBeside = beside && !!found?.beside
  const panelView = panel && !isPassing && <PanelView roomId={roomId} id={panel} found={found} under={under} beside={isPanelBeside} argument={argument} onBack={() => void way.fromPanel(under?.id)} />
  const roomBanners = <div className="room-banners" {...settled}><Contributions items={banners} props={{roomId}} /></div>
  return (
    <div className="room" data-room={roomId} data-thread={threadId ?? undefined} style={theme} data-themed={hasColours(theme) || undefined} data-beside={(beside && threadId !== null) || isPanelBeside || undefined}>
      <section className="conversation" inert={isUnder}>
        <header className="bar">
          <BackToRooms roomId={roomId} />
          <h2><a href={aboutFrom(null)}><span className="name">{plainName(room.name)}</span><NotEncrypted room={room} /></a></h2>
          {room.personId && isWithPerson && <TrustSign personId={room.personId} link />}
          <Contributions items={roomActions} props={{roomId}} />
        </header>
        {isIn && <Contributions items={lines} props={{roomId}} />}
        {roomBanners}
        {/* The conversation has to know where to open before it does. */}
        {room.invited ? <Invitation room={room} /> : isPassing && threadId === null ? <div className="timeline-frame"><p className="toast waiting" role="status">Loading messages…</p></div>
          : <Conversation roomId={roomId} around={around} covered={(!!panel && !isPanelBeside) || isUnder} textBox={!isUnder} />}
      </section>
      {threadId === null ? <AroundProvider roomId={roomId} around={around}>{panelView}</AroundProvider> : (
        <ThreadProvider key={threadId} roomId={roomId} threadId={threadId}>
          <Over title="Thread" of={isUnder && plainName(room.name)} warning={isUnder && <NotEncrypted room={room} href={aboutFrom(threadId)} />} actions={<Contributions items={threadActions} props={{roomId}} />} className="thread" isCovered={isPanelBeside} leave={beside ? '×' : '‹'} onBack={way.fromThread}>
            {isUnder && roomBanners}
            <Conversation roomId={roomId} covered={!!panel} />
          </Over>
          {panelView}
        </ThreadProvider>
      )}
    </div>
  )
}
