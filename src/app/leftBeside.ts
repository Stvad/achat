import type {ChatApi} from '@/chat/api'
import {createKeptIds, forgetKeptIds} from '@/chat/keptIds'
import {hasRoomBeside, watchRoomBeside} from './beside'
import {panelsFacet} from './extensionPoints'
import type {Layers} from './extensions/layers'
import {aroundHref, besideHref, comeAgain, goByItself, hasComeBack, hrefShown, panelHref, provideLeftBeside, providePagesBeside, readRoute, roomHref, routeNow, threadHref, type Route} from './route'

const KIND = 'achat.beside'
/** For signing out. */
export const forgetLeftBeside = forgetKeptIds(KIND)
/** The conversations that somebody was in last. */
const MOST = 200

type Beside = Pick<Route, 'threadId' | 'panel' | 'argument'>
const hrefOf = (roomId: string, {threadId, panel, argument}: Beside) =>
  (panel === null ? threadHref(roomId, threadId) : panelHref(roomId, panel, argument ?? undefined, threadId))

/** Keeps what each conversation has beside it: a thread, or a page that shows there. Only closing it there ends that, so nothing is noted while
 *  there's no space for it. `src/app/route.ts` brings it back. Returns what ends it. */
export const keepBeside = ({chat, layers, userId}: {chat: Pick<ChatApi, 'ready' | 'room' | 'threads' | 'subscribe'>; layers: Pick<Layers, 'read'>; userId: string}): (() => void) => {
  const kept = createKeptIds(KIND, userId)
  const isOf = (roomId: string) => (href: string) => readRoute(href).roomId === roomId
  const pageOf = (roomId: string, id: string) => layers.read(panelsFacet, roomId).find(panel => panel.id === id)
  /** Nothing is left of it but that somebody deleted it. Not before its messages are here. */
  const isGone = (roomId: string, threadId: string) => {
    const messages = chat.threads.in(roomId, threadId).messages(roomId)
    return messages.length > 0 && messages.every(({kind}) => kind === 'deleted')
  }

  const isBeside = (roomId: string, panel: string | null) => hasRoomBeside() && (panel === null || pageOf(roomId, panel)?.beside === true)

  const find = (roomId: string): string | null => {
    const left = hasRoomBeside() && kept.all().find(isOf(roomId))
    const room = chat.room(roomId)
    if (!left || room?.invited || (!room && chat.ready())) return null
    const {threadId, panel, argument} = readRoute(left)
    const thread = threadId !== null && !isGone(roomId, threadId) ? threadId : null
    const page = panel !== null && pageOf(roomId, panel)?.beside ? panel : null
    return thread === null && page === null ? null : hrefOf(roomId, {threadId: thread, panel: page, argument})
  }

  const note = () => {
    const {roomId, around, threadId, panel} = readRoute(hrefShown())
    if (roomId === null) return
    const isNothing = threadId === null && panel === null
    if (!hasRoomBeside()) {
      // Nobody has used it, and now it would cover the conversation.
      if (!isNothing && hasComeBack()) goByItself(aroundHref(roomHref(roomId), around))
      return
    }
    // It covers everything, or leads on.
    if (panel !== null && !pageOf(roomId, panel)?.beside) return
    const before = kept.all().filter(isOf(roomId))
    /** It couldn't come back yet, such as before its extension has started. Then nothing says that it was closed. */
    const isWaiting = (isNothing && !chat.room(roomId)) || before.map(readRoute).some(left =>
      left.panel !== null && !pageOf(roomId, left.panel) && (isNothing || (hasComeBack() && panel === null && left.threadId === threadId)))
    if (isWaiting) return
    kept.remove(before)
    if (isNothing) return
    kept.add(besideHref(hrefShown()))
    kept.remove(kept.all().slice(0, -MOST))
  }
  /** After a start, a thread comes back before its messages. */
  const closeIfGone = () => {
    const {roomId, around, threadId, panel, argument} = routeNow()
    if (roomId === null || threadId === null || !hasComeBack() || !isGone(roomId, threadId)) return
    goByItself(aroundHref(hrefOf(roomId, {threadId: null, panel, argument}), around))
  }

  const resized = () => (hasRoomBeside() ? comeAgain() : note())
  const endings = [provideLeftBeside(find), providePagesBeside(isBeside), watchRoomBeside(resized), chat.subscribe(closeIfGone)]
  addEventListener('hashchange', note)
  resized()
  return () => {
    removeEventListener('hashchange', note)
    endings.forEach(end => end())
  }
}
