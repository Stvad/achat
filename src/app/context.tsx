import {createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore, type ReactNode} from 'react'
import type {ChatApi, Message} from '@/chat/api'
import type {Facet, FacetRuntime} from '@/facets/facet.js'
import {createComposers, type Composers, type Draft} from './composers'
import type {Extensions} from './extensions/running'
import {createJumps, type Jumps} from './jumps'
import {createRoomFacets} from './roomFacets'
import {roomHref} from './route'

const Context = createContext<{chat: ChatApi; runtime: FacetRuntime; extensions: Extensions | null; roomFacets: ReturnType<typeof createRoomFacets>; composers: Composers; jumps: Jumps} | null>(null)

export const AppProvider = ({chat, runtime, extensions = null, children}: {chat: ChatApi; runtime: FacetRuntime; extensions?: Extensions | null; children: ReactNode}) => {
  const value = useMemo(() => ({chat, runtime, extensions, roomFacets: createRoomFacets(runtime), composers: createComposers(chat.drafts), jumps: createJumps()}), [chat, runtime, extensions])
  return <Context value={value}>{children}</Context>
}

const useApp = () => {
  const app = useContext(Context)
  if (!app) throw new Error('Must be used inside AppProvider')
  return app
}

export const useChat = (): ChatApi => useApp().chat
export const useComposers = (): Composers => useApp().composers
export const useDraft = (roomId: string): Draft => {
  const composers = useComposers()
  return useSyncExternalStore(composers.subscribe, () => composers.read(roomId))
}
/** Returns a function that shows a message, given the server's id, in its room. `messageHref` is the link for it. */
export const useJump = () => {
  const {jumps} = useApp()
  return useCallback((roomId: string, eventId: string, {replace = false} = {}) => {
    jumps.ask({roomId, eventId})
    if (location.hash === roomHref(roomId)) return
    if (replace) location.replace(roomHref(roomId))
    else location.hash = roomHref(roomId)
  }, [jumps])
}
/** For the room's view: where someone asked to go, and what to call once there. */
export const useJumpTarget = (roomId: string) => {
  const {jumps} = useApp()
  return {jump: useSyncExternalStore(jumps.subscribe, () => jumps.read(roomId)), done: jumps.done}
}
/** For controls beside the text box that send something themselves: the message being answered, and
 *  what to call once the answer is on its way. What's typed stays. */
export const useAnswering = (roomId: string): {replyTo: Message | undefined; answered: () => void} => {
  const composers = useComposers()
  const {mode} = useDraft(roomId)
  return {
    replyTo: mode?.replyTo,
    // Another answer may have been started meanwhile.
    answered: useCallback(() => { if (mode?.replyTo && composers.read(roomId).mode === mode) composers.finish(roomId) }, [composers, roomId, mode]),
  }
}
export const useFacet = <Input, Output>(facet: Facet<Input, Output>): Output => useApp().runtime.read(facet)

/** With what the room's own extensions contribute. For what a room may change. */
export const useRoomFacet = <Input, Output>(facet: Facet<Input, Output>, roomId: string): Output => {
  const {roomFacets} = useApp()
  return useSyncExternalStore(useCallback(listener => roomFacets.subscribe(facet.id, listener), [roomFacets, facet]), () => roomFacets.read(facet, roomId))
}
/** Which extensions of rooms are on, and turning them on and off. Draws again when that changes. */
export const useExtensions = (): Extensions => {
  const {extensions} = useApp()
  if (!extensions) throw new Error('Extensions can’t run here')
  useSyncExternalStore(extensions.subscribe, extensions.version)
  return extensions
}

/** Reads from the chat and re-reads after every change. `select` must depend only on `deps`. */
export const useChatData = <T,>(select: (chat: ChatApi) => T, deps: readonly unknown[]): T => {
  const chat = useChat()
  const version = useSyncExternalStore(chat.subscribe, chat.version)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => select(chat), [chat, version, ...deps])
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
