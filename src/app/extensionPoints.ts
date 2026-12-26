import type {ComponentType} from 'react'
import type {ChatApi, Message} from '@/chat/api'
import {dedupById, defineFacet} from '@/facets/facet.js'
import type {ComposerMode} from './composers'

/** Draws the inside of a message. The last matching contribution wins, so an extension
 *  registered later can take over a kind, or only one room's messages of that kind. */
export interface MessageRenderer {
  id: string
  matches: (message: Message) => boolean
  Component: ComponentType<{message: Message}>
}
export const messageRenderersFacet = defineFacet<MessageRenderer>({
  id: 'message-renderers',
  combine: dedupById('message-renderers'),
})

/** Something shown with every message it applies to, such as what it replies to. Return null when
 *  there's nothing to show. `top` and `bottom` are inside the bubble, `below` is under it. */
export interface MessageExtra {
  id: string
  place: 'top' | 'bottom' | 'below'
  Component: ComponentType<{message: Message}>
}
export const messageExtrasFacet = defineFacet<MessageExtra>({
  id: 'message-extras',
  combine: dedupById('message-extras'),
})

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
export const messageActionsFacet = defineFacet<MessageAction>({
  id: 'message-actions',
  combine: dedupById('message-actions'),
})

/** A control in the room's header. Usually a link to a panel (`panelHref`). */
export interface RoomAction {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const roomActionsFacet = defineFacet<RoomAction>({
  id: 'room-actions',
  combine: dedupById('room-actions'),
})

/** A screen over the conversation, with its own address, so the phone's back button closes it. */
export interface Panel {
  id: string
  title: string
  Component: ComponentType<{roomId: string; argument: string | null}>
}
export const panelsFacet = defineFacet<Panel>({
  id: 'panels',
  combine: dedupById('panels'),
})

/** A control beside the text box. */
export interface ComposerAction {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const composerActionsFacet = defineFacet<ComposerAction>({
  id: 'composer-actions',
  combine: dedupById('composer-actions'),
})

/** Something to tell or ask the person, above the room list. Render nothing when there's nothing. */
export interface Notice {
  id: string
  Component: ComponentType
}
export const noticesFacet = defineFacet<Notice>({
  id: 'notices',
  combine: dedupById('notices'),
})

/** Something at the bottom of the room list panel, for the app as a whole rather than a room. */
export interface SidePanelItem {
  id: string
  Component: ComponentType
}
export const sidePanelItemsFacet = defineFacet<SidePanelItem>({
  id: 'side-panel-items',
  combine: dedupById('side-panel-items'),
})

export const pickRenderer = (renderers: readonly MessageRenderer[], message: Message): MessageRenderer | undefined =>
  renderers.findLast(renderer => renderer.matches(message))
