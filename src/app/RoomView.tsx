import {useEffect, type ReactNode} from 'react'
import type {ChatApi} from '@/chat/api'
import {BackToRooms} from './BackToRooms'
import {hasRoomBeside, useRoomBeside} from './beside'
import {Boundary, Contributions} from './Boundary'
import {AroundProvider, composersOf, ThreadProvider, useChat, useChatData, useExtensions, useFacet, useJump, useStepsBack} from './context'
import {Conversation} from './Conversation'
import {panelsFacet, roomActionsFacet, roomBannersFacet, roomLinesFacet, threadActionsFacet, type Panel} from './extensionPoints'
import {Invitation} from './Invitation'
import {wayBack} from './leave'
import {NotEncrypted} from './NotEncrypted'
import {plainName, TrustSign} from './TrustSign'
import {arrivedIn, goInstead, isToWrite, leadsOn, messageIn, panelHref, readRoute, roomListHref, saysWhere, threadHref, useBehind, type Route} from './route'
import {dropSecondTap, useSettled} from './settled'
import {closeSheets} from './Sheet'
import {focusAt, forgetUse, leaveRoomBox, useKeyboardFocus} from './shortcuts/focus'
import {hasColours, useTheme} from './theme'

/** A page over the conversation or beside it, with a button that goes back. `of` says which conversation, where that isn't on the screen. */
const Over = ({title, of, warning, actions, className = '', panel, under, isCovered = false, leave = '‹', onBack, children}: {title: string | undefined; of?: string | false; warning?: ReactNode; actions?: ReactNode; className?: string; panel?: string; under?: Panel; isCovered?: boolean; leave?: string; onBack: () => void; children: ReactNode}) => {
  const section = useKeyboardFocus(isCovered)
  return (
    <section className={`panel ${className}`} aria-label={title} data-panel={panel} data-under={under?.id} inert={isCovered} ref={section}>
      <header className="bar">
        <button className="icon-button back" aria-label={`Back to ${under ? under.title : 'the conversation'}`} onClick={tap => {
          // There, what comes into its place can have the same button. Elsewhere two taps lead back two steps.
          if (hasRoomBeside()) dropSecondTap(tap)
          onBack()
        }}>{leave}</button>
        <h2>{title ?? 'Nothing here'}{of && <small className="quiet">{of}</small>}</h2>
        {warning}
        {actions}
      </header>
      <Boundary fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}>{children}</Boundary>
    </section>
  )
}

const PanelView = ({roomId, id, found, under, beside, isCovered, argument, onBack}: {roomId: string; id: string; found: Panel | undefined; under: Panel | undefined; beside: boolean; isCovered: boolean; argument: string | null; onBack: () => void}) => (
  <Over panel={id} under={under} title={found?.title} className={beside ? 'beside' : ''} isCovered={isCovered} leave={beside ? '×' : '‹'} onBack={onBack}>{found && <found.Component roomId={roomId} argument={argument} onClose={onBack} />}</Over>
)

/** Whoever leaves a room or a thread doesn't wait for the message to answer any more, and finds what was there before. A thread that opens beside
 *  its room leaves that where it is. Not in the text box, which isn't always drawn. */
const useAnswerUntilLeft = (chat: ChatApi, roomId: string, threadId: string | null, isThere: boolean) => useEffect(() => {
  if (!isThere) return
  const composers = threadId === null ? composersOf(chat) : composersOf(chat).in(threadId)
  return () => { if (composers.read(roomId).answers !== null) composers.finish(roomId) }
}, [chat, roomId, threadId, isThere])

export const RoomView = ({roomId, ...address}: {roomId: string} & Omit<Route, 'roomId' | 'screen' | 'at'>) => {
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
  useStepsBack(roomId)
  const {panel, argument, threadId} = address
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
  const behind = useBehind()
  /** What's in the conversation's place and beside it. A photo and the like is in front of that, and a link on its way to a message leaves it there. */
  const shown = behind ?? address
  /** The thread lies over the conversation. */
  const isInstead = shown.threadId !== null && (!beside || shown.isThreadInstead)
  useAnswerUntilLeft(chat, roomId, null, !isInstead)
  useAnswerUntilLeft(chat, roomId, shown.threadId, shown.threadId !== null)
  useEffect(() => { if (shown.isThreadInstead) forgetUse() }, [shown.isThreadInstead, shown.threadId])
  const isPassing = leadsOn(address)
  if (!room) return <p className="quiet pad">You’re not in this room, or it hasn’t loaded yet. <a href={roomListHref}>All rooms</a></p>
  const aboutFrom = (thread: string | null) => (about && !room.invited ? panelHref(roomId, about.id, undefined, thread) : undefined)
  const pageOf = (id: string) => panels.find(one => one.id === id)
  const sidePage = beside && shown.panel !== null && pageOf(shown.panel)?.beside ? shown.panel : null
  const frontPage = isPassing || panel === sidePage ? null : panel
  const pages = [
    // The same view of the room whatever the conversation shows, or each result would begin the page anew.
    ...(sidePage === null ? [] : [{...shown, panel: sidePage, threadId: shown.isThreadInstead ? null : shown.threadId, around: null, isSide: true}]),
    ...(frontPage === null ? [] : [{...address, panel: frontPage, isSide: false}]),
  ].map(({panel: id, isSide, ...at}) => {
    const found = pageOf(id)
    // Not one that's under another itself: two that name each other could never be closed.
    const under = panels.find(one => one.id === found?.under && !one.under)
    // With a key, so that a page stays as it is when the window gets wide or narrow, and when the thread under it goes.
    return (
      <AroundProvider key={`${id}/${at.argument}`} roomId={roomId} around={at.around} threadId={at.threadId}>
        <PanelView roomId={roomId} id={id} found={found} under={under} beside={isSide} isCovered={isSide && frontPage !== null} argument={at.argument} onBack={() => void wayBack(roomId, address.threadId, address.around).fromPanel(under?.id)} />
      </AroundProvider>
    )
  })
  const roomBanners = <div className="room-banners" {...settled}><Contributions items={banners} props={{roomId}} /></div>
  const isCovered = frontPage !== null
  return (
    <div className="room" data-room={roomId} data-thread={shown.threadId ?? undefined} style={theme} data-themed={hasColours(theme) || undefined} data-beside={(beside && shown.threadId !== null) || sidePage !== null || undefined}>
      <section className="conversation" inert={isInstead}>
        {/* The × of what a link opens beside it can come right under the tap. */}
        <header className="bar" onClick={tap => { if (hasRoomBeside() && (tap.target as Element).closest('a')) dropSecondTap(tap) }}>
          <BackToRooms roomId={roomId} />
          <h2><a href={aboutFrom(null)}><span className="name">{plainName(room.name)}</span><NotEncrypted room={room} /></a></h2>
          {room.personId && isWithPerson && <TrustSign personId={room.personId} link />}
          <Contributions items={roomActions} props={{roomId}} />
        </header>
        {isIn && <Contributions items={lines} props={{roomId}} />}
        {roomBanners}
        {/* The conversation has to know where to open before it does. */}
        {room.invited ? <Invitation room={room} /> : isPassing && shown === address && threadId === null ? <div className="timeline-frame"><p className="toast waiting" role="status">Loading messages…</p></div>
          : <Conversation roomId={roomId} around={shown.around} covered={isCovered || isInstead} textBox={!isInstead} />}
      </section>
      {shown.threadId !== null && (
        <ThreadProvider key={shown.threadId} roomId={roomId} threadId={shown.threadId}>
          <Over title="Thread" of={isInstead && plainName(room.name)} warning={isInstead && <NotEncrypted room={room} href={aboutFrom(shown.threadId)} />} actions={<Contributions items={threadActions} props={{roomId}} />} className={shown.isThreadInstead ? 'thread instead' : 'thread'} isCovered={sidePage !== null && !isInstead} leave={isInstead ? '‹' : '×'} onBack={wayBack(roomId, shown.threadId, shown.around).fromThread}>
            {isInstead && roomBanners}
            <Conversation roomId={roomId} covered={isCovered || (sidePage !== null && !isInstead)} />
          </Over>
        </ThreadProvider>
      )}
      {pages}
    </div>
  )
}
