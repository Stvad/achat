import type {ComponentType} from 'react'
import type {ChatApi, Message} from '@/chat/api'
import {dedupById, defineFacet} from '@/facets/facet.js'
import type {ComposerMode} from './composers'

/** A list of contributions. Of two with the same id, the later one replaces the earlier. */
const listFacet = <T extends {id: string}>(id: string) => defineFacet<T>({id, combine: dedupById(id)})

/** Draws the inside of a message. The last matching contribution wins, so an extension
 *  registered later can take over a kind, or only one room's messages of that kind. */
export interface MessageRenderer {
  id: string
  matches: (message: Message) => boolean
  Component: ComponentType<{message: Message}>
}
export const messageRenderersFacet = listFacet<MessageRenderer>('message-renderers')

/** Something shown with every message it applies to, such as what it replies to. Return null when
 *  there's nothing to show. `top` and `bottom` are inside the bubble, `below` is under it. */
export interface MessageExtra {
  id: string
  place: 'top' | 'bottom' | 'below'
  Component: ComponentType<{message: Message}>
}
export const messageExtrasFacet = listFacet<MessageExtra>('message-extras')

/** Something to do with one message, in the menu it opens. */
export interface MessageAction {
  id: string
  label: string
  /** Shown in the colour for things that can't be undone. */
  destructive?: boolean
  applies?(message: Message, chat: ChatApi): boolean
  /** If it rejects, the menu shows the reason. */
  run(message: Message, app: {chat: ChatApi; compose(mode: ComposerMode): void}): void | Promise<void>
}
export const messageActionsFacet = listFacet<MessageAction>('message-actions')

/** A control in the room's header. Usually a link to a panel (`panelHref`). */
export interface RoomAction {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const roomActionsFacet = listFacet<RoomAction>('room-actions')

/** Something under the room's header. It may lie over the conversation, but not push it down. */
export interface RoomBanner {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const roomBannersFacet = listFacet<RoomBanner>('room-banners')

/** A screen over the conversation, with its own address, so the phone's back button closes it. */
export interface Panel {
  id: string
  title: string
  /** `onClose` goes back to the conversation, as the button at the top does. */
  Component: ComponentType<{roomId: string; argument: string | null; onClose: () => void}>
}
export const panelsFacet = listFacet<Panel>('panels')

/** A control beside the text box. */
export interface ComposerAction {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const composerActionsFacet = listFacet<ComposerAction>('composer-actions')

/** Something to tell or ask the person, above the room list. Render nothing when there's nothing. */
export interface Notice {
  id: string
  Component: ComponentType
}
export const noticesFacet = listFacet<Notice>('notices')

/** Something at the bottom of the room list panel, for the app as a whole rather than a room. */
export interface SidePanelItem {
  id: string
  Component: ComponentType
}
export const sidePanelItemsFacet = listFacet<SidePanelItem>('side-panel-items')

/** Messages are written by others, so a feature can meet content it didn't expect. */
const judge = (check: () => boolean): boolean => {
  try {
    return check()
  } catch (error) {
    console.warn('A feature couldn’t judge a message', error)
    return false
  }
}

export const pickRenderer = (renderers: readonly MessageRenderer[], message: Message): MessageRenderer | undefined =>
  renderers.findLast(renderer => judge(() => renderer.matches(message)))

export const pickActions = (actions: readonly MessageAction[], message: Message, chat: ChatApi): readonly MessageAction[] =>
  actions.filter(action => judge(() => action.applies?.(message, chat) ?? true))
