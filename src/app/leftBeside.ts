import type {ChatApi} from '@/chat/api'
import {createKeptIds, forgetKeptIds} from '@/chat/keptIds'
import {hasRoomBeside, watchRoomBeside} from './beside'
import {panelsFacet} from './extensionPoints'
import type {Layers} from './extensions/layers'
import {aroundHref, comeAgain, findLeftBeside, goExactly, hasComeBack, panelHref, readRoute, roomHref, routeNow, threadHref, type Route} from './route'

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

  const find = (roomId: string): string | null => {
    const left = hasRoomBeside() && kept.all().find(isOf(roomId))
    const room = chat.room(roomId)
    if (!left || room?.invited || (!room && chat.ready())) return null
    const {threadId, panel, argument} = readRoute(left)
    const thread = threadId !== null && !isGone(roomId, threadId) ? threadId : null
    const page = panel !== null && pageOf(roomId, panel)?.beside ? {panel, argument} : {panel: null, argument: null}
    return thread === null && page.panel === null ? null : hrefOf(roomId, {threadId: thread, ...page})
  }

  const note = () => {
    const route = routeNow()
    const {roomId, threadId, panel} = route
    if (roomId === null || !hasRoomBeside()) return
    const before = kept.all().filter(isOf(roomId))
    const isNothing = threadId === null && panel === null
    /** Nothing says that it was closed if it couldn't come back, such as before its extension has started. An address that leads on has no page either. */
    const isMissing = (page: string | null) => page !== null && !pageOf(roomId, page)
    if (isNothing ? before.some(href => isMissing(readRoute(href).panel)) : panel !== null && !pageOf(roomId, panel)?.beside) return
    kept.remove(before)
    if (isNothing) return
    kept.add(hrefOf(roomId, route))
    kept.remove(kept.all().slice(0, -MOST))
  }
  /** After a start, a thread comes back before its messages. */
  const closeIfGone = () => {
    const {roomId, around, threadId, panel, argument} = routeNow()
    if (roomId === null || threadId === null || !hasComeBack() || !isGone(roomId, threadId)) return
    goExactly(aroundHref(panel === null ? roomHref(roomId) : hrefOf(roomId, {threadId: null, panel, argument}), around))
  }
  const comeBack = () => {
    comeAgain()
    note()
  }

  const endings = [findLeftBeside(find), watchRoomBeside(comeBack), chat.subscribe(closeIfGone)]
  addEventListener('hashchange', note)
  comeBack()
  return () => {
    removeEventListener('hashchange', note)
    endings.forEach(end => end())
  }
}
