import type {ComponentType} from 'react'
import type {ChatApi, Mention, Message, OutgoingText, RoomSummary} from '@/chat/api'
import {dedupById, defineFacet} from '@/facets/facet.js'
import type {ComposerMode} from './composers'
import type {Keys} from './shortcuts/keys'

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

/** A stretch of a text that becomes a link. */
export interface TextLink {
  start: number
  end: number
  href: string
}
/** Makes links of something people write, such as #12 for an issue. Read with `useRoomFacet`. */
export interface TextLinks {
  id: string
  /** Where links go in a line of a message. Code and what's a link already are not in it: each is one U+FFFC. */
  find(text: string): readonly TextLink[]
}
export const textLinksFacet = listFacet<TextLinks>('text-links')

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
  /** Makes swiping the message to the right do this too, showing this character meanwhile. With
   *  several, the last one that applies wins. */
  swipeIcon?: string
  /** Do this to the message that has the focus. As with a `Shortcut` of the same id, `shortcutKeysFacet` can change them. */
  keys?: Keys | readonly Keys[]
  applies?(message: Message, chat: ChatApi): boolean
  /** If it rejects, the menu shows the reason. */
  run(message: Message, app: {chat: ChatApi; compose(mode: ComposerMode): void}): void | Promise<void>
}
export const messageActionsFacet = listFacet<MessageAction>('message-actions')

/** How a `ComposerMode` with this id sends. Apart from the mode itself, because that's kept when achat closes.
 *  All that's sure about the message by then is who sent it and its `eventId`. */
export interface ComposerModeSender {
  id: string
  send(text: OutgoingText, message: Message, chat: ChatApi): Promise<void>
}
export const composerModesFacet = listFacet<ComposerModeSender>('composer-modes')

/** Something above the actions in the menu a message opens. */
export interface MessageMenuTop {
  id: string
  applies?(message: Message, chat: ChatApi): boolean
  Component: ComponentType<{message: Message; close: () => void}>
}
export const messageMenuTopFacet = listFacet<MessageMenuTop>('message-menu-top')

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
  /** Opens when the room's name in the header is tapped. The last one that says so wins. */
  aboutRoom?: boolean
  /** The page about the room links to it, by its title. */
  fromAbout?: boolean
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

/** Something to send that isn't text, in the menu of the plus beside the text box. It either asks the
 *  device for files, or opens something in place of the menu. */
export type PlusItem = {id: string; label: string; Icon: ComponentType} & (
  /** `accept` is that of a file input. `chat` is the room's or the thread's, wherever the plus is. */
  | {accept: string; onFiles(files: readonly File[], roomId: string, chat: ChatApi): void}
  | {Component: ComponentType<{roomId: string; onClose: () => void}>}
)
export const plusMenuFacet = listFacet<PlusItem>('plus-menu')

/** Something to offer while writing, such as people's names after an @. */
export interface ComposerSuggestion {
  id: string
  label: string
  detail?: string
  /** Takes the place of what `trigger` matched. */
  text: string
  /** Whom it stands for. `mention.text` must be part of `text`. */
  mention?: Mention
}
export interface ComposerSuggester {
  id: string
  /** Matched against the text before the cursor, so it should end in `$`. */
  trigger: RegExp
  suggest(match: RegExpExecArray, roomId: string, chat: ChatApi): Promise<readonly ComposerSuggestion[]>
}
export const composerSuggestersFacet = listFacet<ComposerSuggester>('composer-suggesters')

/** A line between the conversation and the text box, such as who is typing. Render nothing when there's nothing. */
export interface RoomStatus {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const roomStatusFacet = listFacet<RoomStatus>('room-status')
/** Ways to narrow the room list, offered above it. One is active at a time. */
export interface RoomFilters {
  id: string
  /** Read again on every change, so the choices can depend on what's there. */
  choices(chat: ChatApi): readonly RoomFilter[]
}
export interface RoomFilter {
  id: string
  label: string
  matches(room: RoomSummary): boolean
}
export const roomFiltersFacet = listFacet<RoomFilters>('room-filters')

/** More results under the rooms that match, while someone types in the search box above the list, or in ⌘K. While they're
 *  still those for other words, they have to be in something with `aria-busy`, so that Enter doesn't take one of them. */
export interface SearchSection {
  id: string
  Component: ComponentType<{query: string}>
}
export const searchSectionsFacet = listFacet<SearchSection>('search-sections')

/** A screen over the room list, with its own address (`screenHref`), so the back button closes it. */
export interface Screen {
  id: string
  title: string
  Component: ComponentType<{argument: string | null}>
}
export const screensFacet = listFacet<Screen>('screens')

/** A button floating over the bottom of the room list, where a thumb reaches. */
export interface RoomListButton {
  id: string
  Component: ComponentType
}
export const roomListButtonsFacet = listFacet<RoomListButton>('room-list-buttons')

/** Something to do with a room, in the menu it opens in the room list. */
export interface RoomMenuItem {
  id: string
  label(room: RoomSummary): string
  destructive?: boolean
  applies?(room: RoomSummary, chat: ChatApi): boolean
  /** If it rejects, the menu shows the reason. */
  run(room: RoomSummary, app: {chat: ChatApi}): void | Promise<void>
}
export const roomMenuFacet = listFacet<RoomMenuItem>('room-menu')

/** Something to tell or ask the person, above the room list. Render nothing when there's nothing. */
export interface Notice {
  id: string
  Component: ComponentType
}
export const noticesFacet = listFacet<Notice>('notices')

/** A part of the Settings screen, for the app as a whole rather than a room. */
export interface Setting {
  id: string
  /** A `SettingsSection`, or null where the setting doesn't apply. It's there only while Settings is
   *  open: what has to go on without that belongs in `backgroundFacet`. */
  Component: ComponentType
}
export const settingsFacet = listFacet<Setting>('settings')

/** A way to unlock a new device without the recovery key, offered beside it. */
export interface UnlockWay {
  id: string
  label: string
  href: string
  applies(chat: ChatApi): boolean
}
export const unlockWaysFacet = listFacet<UnlockWay>('unlock-ways')

/** Work that goes on for as long as someone is signed in, whatever is on the screen. */
export interface BackgroundWork {
  id: string
  /** Returns what ends it. */
  start(chat: ChatApi): () => void
}
export const backgroundFacet = listFacet<BackgroundWork>('background')

/** The text box, while someone writes in it. */
export interface Writing {
  text: string
  /** What's selected. The same where only the cursor is. */
  start: number
  end: number
  /** The `ComposerMode` it's in. */
  mode: string | null
  /** Undo takes it back, as if it had been typed. */
  change(next: {text: string; start: number; end: number}): void
}

/** Where keys were pressed, and what can be done from there. */
export interface ShortcutPlace {
  /** Of the conversation that was used last. In a thread, it's the thread's. */
  chat: ChatApi
  /** For what isn't about that conversation. */
  wholeChat: ChatApi
  roomId: string | null
  threadId: string | null
  /** The message that has the focus. */
  message: Message | null
  writing: Writing | null
  /** The conversations as the list shows them. */
  rooms: readonly string[]
  /** Goes to an address (`src/app/route.ts`), with the focus where someone would write or choose there. */
  open(href: string): void
  /** Opens a sheet. */
  show(sheet: {label: string; wide?: boolean; Component: ComponentType<{close: () => void}>}): void
  compose(mode: ComposerMode): void
  /** Puts words where the cursor is in the text box. */
  write(text: string): void
}

/** The headings in the list of all shortcuts, in this order. */
export const SHORTCUT_GROUPS = ['Getting around', 'On a message', 'Writing', 'Reading'] as const

/** Something that keys do. */
export interface Shortcut {
  id: string
  /** What it does, for the list of all shortcuts. */
  label: string
  group?: typeof SHORTCUT_GROUPS[number]
  keys: Keys | readonly Keys[]
  /** Anywhere, if it isn't said. `conversation`: only with one open that the person is in. `writing`: only while its text box has the focus.
   *  `message`: only while a message has it. Nowhere else can the keys be a letter alone. */
  where?: 'conversation' | 'writing' | 'message'
  /** No extension of a room can take its place or its keys. For getting around, which has to work the same in every room. */
  always?: boolean
  /** False keeps it out of the list of shortcuts, where another one speaks for it. */
  listed?: boolean
  /** Goes on for as long as the keys are held. */
  repeats?: boolean
  /** Otherwise the keys do what they'd do without this. */
  applies?(place: ShortcutPlace): boolean
  /** If it rejects, the person sees the reason. */
  run(place: ShortcutPlace): void | Promise<void>
}
export const shortcutsFacet = listFacet<Shortcut>('shortcuts')

/** Other keys for a shortcut, or for a message action, by its id. An empty list turns it off. */
export interface ShortcutKeys {
  id: string
  keys: Keys | readonly Keys[]
}
export const shortcutKeysFacet = listFacet<ShortcutKeys>('shortcut-keys')

/** Messages are written by others, so a feature can meet content it didn't expect. */
const judge = (check: () => boolean): boolean => {
  try {
    return check()
  } catch (error) {
    console.warn('A feature couldn’t judge a message or room', error)
    return false
  }
}

export const pickRenderer = (renderers: readonly MessageRenderer[], message: Message): MessageRenderer | undefined =>
  renderers.findLast(renderer => judge(() => renderer.matches(message)))

/** Those that apply to a message or room. */
export const pickActions = <Subject, Action extends {applies?(subject: Subject, chat: ChatApi): boolean}>(
  actions: readonly Action[], subject: Subject, chat: ChatApi,
): readonly Action[] => actions.filter(action => judge(() => action.applies?.(subject, chat) ?? true))
