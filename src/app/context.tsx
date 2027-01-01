import {createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode} from 'react'
import type {ChatApi, Message} from '@/chat/api'
import {placeOf, roomOf} from '@/chat/timeline'
import type {Facet, FacetRuntime} from '@/facets/facet.js'
import {hasRoomBeside} from './beside'
import {createComposers, type Composers} from './composers'
import {createLayers, type Layers} from './extensions/layers'
import type {Extensions} from './extensions/running'
import {createJumps, type Jump, type Jumps} from './jumps'
import {leaveOlderPlace, leaveTo} from './leave'
import {aroundHref, besideHref, besideMessageHref, goExactly, goInstead, hasBeside, hrefBefore, hrefNow, hrefShown, isThreadInSight, openExactly, readRoute, routeNow, threadHref} from './route'
import {createSheets, type Sheets} from './sheets'
import {stayOpen} from './stayOpen'

export type {Extensions, ExtensionState} from './extensions/running'
export type {Composers} from './composers'

interface App {
  chat: ChatApi
  /** The same as `chat`, except in a thread or around an old message, where that has only those messages. */
  wholeChat: ChatApi
  layers: Layers
  extensions: Extensions | null
  composers: Composers
  jumps: Jumps
  sheets: Sheets
  /** The conversations as the room list shows them. It says so itself. */
  shownRooms: {current: readonly string[]}
}
const Context = createContext<App | null>(null)

/** One of each for a chat, so a thread has its own, and what's half written in it is still there on coming back. */
const views = new WeakMap<ChatApi, Pick<App, 'chat' | 'composers' | 'jumps'>>()
const viewOf = (chat: ChatApi, makeComposers = () => createComposers(chat.drafts)) => {
  const view = views.get(chat) ?? {chat, composers: makeComposers(), jumps: createJumps()}
  views.set(chat, view)
  return view
}
/** The text boxes of a chat, or of a thread's, where there's no component to ask with `useComposers`. */
export const composersOf = (chat: ChatApi): Composers => viewOf(chat).composers
/** What's written while looking at old messages is written in the room, so it has the same text box. */
const viewIn = (whole: ChatApi, roomId: string, threadId: string | null, around: string | null = null) =>
  threadId !== null ? viewOf(whole.threads.in(roomId, threadId), () => viewOf(whole).composers.in(threadId))
    : around !== null ? viewOf(whole.around.in(roomId, around), () => viewOf(whole).composers) : viewOf(whole)

export const AppProvider = ({chat, runtime, extensions = null, children}: {chat: ChatApi; runtime: FacetRuntime; extensions?: Extensions | null; children: ReactNode}) => {
  const value = useMemo(() => ({...viewOf(chat), wholeChat: chat, layers: extensions?.layers ?? createLayers(runtime), extensions, sheets: createSheets(), shownRooms: {current: []}}), [chat, runtime, extensions])
  return <Context value={value}>{children}</Context>
}

const useApp = () => {
  const app = useContext(Context)
  if (!app) throw new Error('Must be used inside AppProvider')
  return app
}

/** Inside, the room is only this thread: `useChat` gives `ChatApi.threads.in`, and the text box and jumps are its own. */
export const ThreadProvider = ({roomId, threadId, children}: {roomId: string; threadId: string; children: ReactNode}) => {
  const app = useApp()
  const value = useMemo(() => ({...app, ...viewIn(app.wholeChat, roomId, threadId)}), [app, roomId, threadId])
  return <Context value={value}>{children}</Context>
}

/** Inside, the room is only what's around this message (`ChatApi.around.in`). Null for the newest. It shows that message first. With `threadId` it's
 *  that thread instead, without beginning anew when that changes. */
export const AroundProvider = ({roomId, around, threadId = null, children}: {roomId: string; around: string | null; threadId?: string | null; children: ReactNode}) => {
  const app = useApp()
  const value = useMemo(() => ({...app, ...viewIn(app.wholeChat, roomId, threadId, around)}), [app, roomId, threadId, around])
  return <Context value={value}>{children}</Context>
}

/** For what isn't inside a conversation: gives what's inside one, as `useChat` and `useComposers` would there. */
export const useViewIn = () => {
  const {wholeChat} = useApp()
  return useCallback((roomId: string, threadId: string | null, around: string | null = null) => viewIn(wholeChat, roomId, threadId, around), [wholeChat])
}
export const useSheets = (): Sheets => useApp().sheets
export const useShownRooms = () => useApp().shownRooms

const Covered = createContext(false)
/** Says that something lies over what's inside. */
export const CoveredProvider = Covered.Provider
/** Whether something lies over this conversation, such as a thread. The browser can't tell: to it, a covered message is in view. */
export const useIsCovered = (): boolean => useContext(Covered)

export const useChat = (): ChatApi => useApp().chat
/** Always the one with everything, for what there's one of for each sign-in, such as the sound that's playing. */
export const useWholeChat = (): ChatApi => useApp().wholeChat
export const useComposers = (): Composers => useApp().composers
export const useDraft = (roomId: string): ReturnType<Composers['read']> => {
  const composers = useComposers()
  return useSyncExternalStore(composers.subscribe, () => composers.read(roomId))
}
let newestJump = 0
/** What waits unsent in a room's threads, by thread: its text, or nothing where it's only files or a recording. */
export const useThreadDrafts = (roomId: string): ReadonlyMap<string, string> => {
  const whole = useWholeChat()
  const {composers} = viewOf(whole)
  const texts = useSyncExternalStore(composers.subscribe, () => composers.inThreads(roomId))
  const places = useSyncExternalStore(whole.drafts.files.subscribe, whole.drafts.files.places)
  return useMemo(() => {
    const start = placeOf(roomId, '')
    const withFiles = [...places].flatMap(place => (place.startsWith(start) ? [place.slice(start.length)] : []))
    return new Map([...texts, ...withFiles.filter(threadId => !texts.has(threadId)).map(threadId => [threadId, ''] as const)])
  }, [roomId, texts, places])
}
/** Whether files or a recording wait unsent in a room itself, or in one of its threads. */
export const useWaitingFiles = (roomId: string, threadId: string | null = null): boolean => {
  const {files} = useWholeChat().drafts
  return useSyncExternalStore(files.subscribe, () => files.places().has(placeOf(roomId, threadId)))
}
/** The rooms where something waits unsent, also in their threads. */
export const useRoomsWithDrafts = (): ReadonlySet<string> => {
  const whole = useWholeChat()
  const {composers} = viewOf(whole)
  const withWords = useSyncExternalStore(composers.subscribe, composers.rooms)
  const places = useSyncExternalStore(whole.drafts.files.subscribe, whole.drafts.files.places)
  return useMemo(() => new Set([...withWords, ...[...places].map(roomOf)]), [withWords, places])
}
/** Returns a function that shows a message, given the server's id, in its room or in the thread it's in. What's beside the conversation stays
 *  there. `messageHref` is the link for it, which is to be replaced. */
export const useJump = () => {
  const {wholeChat, chat} = useApp()
  const {here} = chat.threads
  const room = useContext(Room)
  return useCallback(async (roomId: string, eventId: string, {replace = false} = {}) => {
    const mine = ++newestJump
    const [from, href] = [hrefNow(), hrefShown()]
    const shown = readRoute(href)
    const isHere = shown.roomId === roomId
    const stays = isHere && hasBeside(shown)
    // The room shows what a thread is about too, but someone who's in the thread stays there.
    const threadId = eventId === here ? here : await wholeChat.threads.of(roomId, eventId) ?? null
    if (mine !== newestJump || hrefNow() !== from) return // gone elsewhere meanwhile
    const isOfMany = replace && stays && threadId === null
    // Someone may be at an old message already, and what's asked for is near it. But nobody needs an older place for what the usual list has.
    const around = !isHere || (isOfMany && wholeChat.messages(roomId).some(message => message.eventId === eventId)) ? null : shown.around
    const to = stays ? besideMessageHref(href, {eventId, threadId, around, isLink: replace}) : aroundHref(threadHref(roomId, threadId), around)
    const isBeside = threadId === null && here !== null && hasRoomBeside()
    const isThere = from === to || (isBeside && !stays) || (replace && stays && hrefBefore() === to)
    const fromHere = replace ? stays && around === shown.around && (threadId === null || isThreadInSight(shown, threadId)) : roomId === room && (threadId === here || isBeside)
    const view = viewIn(wholeChat, roomId, threadId, around)
    if (replace && stays && shown.at === null) viewOf(wholeChat).jumps.origins.delete(roomId)
    view.jumps.ask({roomId, eventId, hasMoved: !isThere, fromHere, isOfMany})
    if (from === to || (isBeside && !stays)) return
    if (replace && stays) leaveTo(to) // one that was there already needs no second step
    else if (replace) goInstead(to)
    else if (stays) openExactly(to)
    else location.hash = to
  }, [wholeChat, here, room])
}
/** Going back and forward through what links led to beside a page, such as the results of a search, goes to those messages again, and at last to where
 *  the conversation was before the first. */
export const useStepsBack = (roomId: string) => {
  const {wholeChat} = useApp()
  useEffect(() => {
    let last = hrefShown()
    const look = () => {
      const [before, href] = [last, hrefShown()]
      last = href
      const [was, now] = [before, href].map(readRoute)
      if (now.roomId !== roomId || !hasBeside(now) || was.at === now.at || besideHref(before) !== besideHref(href)) return
      const {jumps} = viewIn(wholeChat, roomId, now.isThreadInstead ? now.threadId : null, now.around)
      const {origins} = viewOf(wholeChat).jumps
      if (now.at !== null) {
        // Or it's what a link asked for just now.
        if (jumps.read(roomId)?.eventId !== now.at) jumps.ask({roomId, eventId: now.at, hasMoved: true, isOfMany: !now.isThreadInstead, fromHere: was.around === now.around && !now.isThreadInstead})
        return
      }
      const origin = origins.get(roomId)
      origins.delete(roomId)
      if (origin && now.around === null) jumps.ask({roomId, ...origin})
    }
    addEventListener('hashchange', look)
    return () => removeEventListener('hashchange', look)
  }, [wholeChat, roomId])
}
/** Calls off a jump that's still finding out in which room or thread its message is. */
export const forgetNewestJump = () => { newestJump++ }
/** Changes a room between its newest messages and those around an old one, under whatever else is open, and goes to a
 *  message there. */
export const useMove = () => {
  const {wholeChat} = useApp()
  return useCallback((roomId: string, around: string | null, jump: Omit<Jump, 'roomId'> | null) => {
    const route = routeNow()
    if (route.roomId !== roomId || route.around === around) return
    if (jump) viewIn(wholeChat, roomId, null, around).jumps.ask({roomId, eventId: jump.eventId, top: jump.top, cameFrom: jump.cameFrom})
    if (around === null && !jump?.isOfMany) {
      viewOf(wholeChat).jumps.origins.delete(roomId) // going back mustn't lead there now
      return void leaveOlderPlace()
    }
    const to = aroundHref(hrefNow(), around)
    // One old place at a time, so that going back leads to the conversation, or to where the search was.
    if (jump?.hasMoved || route.around !== null || (route.panel !== null && !hasBeside(route))) goExactly(to)
    else location.hash = to
  }, [wholeChat])
}
/** For the room's view: where someone asked to go, what to call once there, and to go to a message that's in this
 *  view for certain. Elsewhere it's `useJump`. */
export const useJumpTarget = (roomId: string) => {
  const {jumps, chat: {around: {here}}} = useApp()
  // An older place opens at its message, whether it's reached by a jump, by going back or by reloading.
  useState(() => { if (here !== null && !jumps.read(roomId)) jumps.ask({roomId, eventId: here}) })
  return {jump: useSyncExternalStore(jumps.subscribe, () => jumps.read(roomId)), done: jumps.done, ask: jumps.ask, origins: jumps.origins}
}
/** For controls beside the text box that send something themselves: the message being answered, and
 *  what to call once the answer is on its way. What's typed stays. */
export const useAnswering = (roomId: string): {replyTo: Message | undefined; answered: () => void} => {
  const composers = useComposers()
  const {mode, answers} = useDraft(roomId)
  return {
    replyTo: mode?.replyTo,
    // Another answer may have been started meanwhile.
    answered: useCallback(() => {
      const now = composers.read(roomId)
      if (mode?.replyTo ? now.mode === mode : answers !== null && now.answers === answers) composers.finish(roomId)
    }, [composers, roomId, mode, answers]),
  }
}
const Room = createContext<string | null>(null)
/** Around what belongs to a room: inside, its extensions count. */
export const RoomProvider = Room.Provider

/** As in a room, for what is about one but isn't inside it, such as a message in search results. */
export const useRoomFacet = <Input, Output>(facet: Facet<Input, Output>, roomId: string | null): Output => {
  const {layers} = useApp()
  return useSyncExternalStore(layers.subscribe, () => layers.read(facet, roomId))
}
/** The same, but what a room's extensions had a hand in is apart. Its author can call it anything, and what they may do is less. */
export const useApart = <Item extends object>(facet: Facet<Item, readonly Item[]>, roomId: string | null): {own: readonly Item[]; ofRoom: readonly Item[]} => {
  const {isOfRoom} = useApp().layers
  const all = useRoomFacet(facet, roomId)
  return useMemo(() => ({own: all.filter(each => !isOfRoom(each)), ofRoom: all.filter(isOfRoom)}), [all, isOfRoom])
}
/** Whether the person's own extension added something, rather than achat. */
export const useIsOfPerson = (): ((item: object) => boolean) => useApp().layers.isOfPerson
/** Everything contributed to a point, by achat and by extensions: the person's own, and inside a room also the room's. */
export const useFacet = <Input, Output>(facet: Facet<Input, Output>): Output => useRoomFacet(facet, useContext(Room))
/** Which extensions of rooms are on, and turning them on and off. Draws again when that changes. */
export const useExtensions = (): Extensions => {
  const {extensions} = useApp()
  if (!extensions) throw new Error('Extensions can’t run here')
  useSyncExternalStore(extensions.subscribe, extensions.version)
  return extensions
}

/** Reads from the chat and re-reads after every change. `select` must depend only on `deps`. Draws again only
 *  when it gives something else, because every message in a long chat has some of these. */
export const useChatData = <T,>(select: (chat: ChatApi) => T, deps: readonly unknown[]): T => {
  const chat = useChat()
  const read = useMemo(() => {
    let last: {version: number; value: T} | null = null
    return () => {
      const version = chat.version()
      if (last?.version !== version) last = {version, value: select(chat)}
      return last.value
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, ...deps])
  return useSyncExternalStore(chat.subscribe, read)
}

/** Like `useState`, for what someone fills in: it's still there after achat was closed. Null when there's
 *  nothing, which is also how to forget it. `isWorth` says whether to keep it, and whether what was kept
 *  still fits. */
export const useKept = <T,>(part: string, place: string, isWorth: (value: Partial<T>) => boolean): [T | null, (value: T | null) => void] => {
  const {drafts} = useChat()
  const [value, setValue] = useState(() => {
    const kept = drafts.saved(part).get(place) as Partial<T> | undefined
    return kept && isWorth(kept) ? kept as T : null
  })
  return [value, useCallback((next: T | null) => {
    setValue(next)
    drafts.save(part, place, next && isWorth(next) ? next : null)
  }, [drafts, part, place, isWorth])]
}

/** For features too. */
export {useStill} from './still'

/** Keeps achat from starting itself again while `busy`, for what that would cut off. */
export const useStayOpen = (busy: boolean): void => {
  useEffect(() => (busy ? stayOpen() : undefined), [busy])
}
