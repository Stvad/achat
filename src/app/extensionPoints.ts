import type {ComponentType} from 'react'
import type {Message} from '@/chat/api'
import {dedupById, defineFacet} from '@/facets/facet.js'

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
