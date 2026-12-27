import type {ComponentType} from 'react'
import type {Arrival, ChatApi, Mention, Message, OutgoingText, RoomPerson, RoomSummary} from '@/chat/api'
import {dedupById, defineFacet, type Facet} from '@/facets/facet.js'
import type {ComposerMode} from './composers'
import {acts, asks, component, either, exactly, finds, flag, ignored, list, maybe, number, onlyOurs, pattern, shape, text, word, yes, type Check, type Shape} from './extensions/shapes'
import {parseKeys, type Keys} from './shortcuts/keys'

/** Who may contribute, besides achat: extensions of rooms and personal ones, only personal ones, or none. */
export type OpenTo = 'room' | 'person' | 'none'
/**
 * A place to contribute to: a list. Of two contributions with the same id, the later one replaces the earlier.
 *
 * To add one, say who may use it and what each part of a contribution has to be (`Shape`). That's all it takes for
 * extensions to contribute, and to change or switch off what's there. docs/decisions/0018-everything-can-be-changed.md
 * says how to choose.
 */
export interface Point<Item extends {id: string} = {id: string}> extends Facet<Item> {
  openTo: OpenTo
  check: Check<Item>
}
const point = <Item extends {id: string}>(id: string, openTo: OpenTo, check: Check<Item>): Point<Item> =>
  ({...defineFacet<Item>({id, combine: dedupById(id)}), openTo, check})
/** Extensions can't replace, change or switch off a contribution with this. For what keeps someone's keys or account
 *  safe, shows whether to trust something, or isn't only about the room it's shown in. */
export interface Fixed {
  fixed?: true
}
const listFacet = <Item extends {id: string}>(id: string, openTo: OpenTo, parts: Omit<Shape<Item & Fixed>, 'id' | 'fixed'>) =>
  point<Item & Fixed>(id, openTo, exactly({...parts, id: text, fixed: onlyOurs} as Shape<Item & Fixed>))

/** Draws the inside of a message. The last matching contribution wins, unless one that's `fixed` matches, so an extension
 *  registered later can take over a kind, or only one room's messages of that kind. */
export interface MessageRenderer {
  id: string
  matches: (message: Message) => boolean
  Component: ComponentType<{message: Message}>
}
export const messageRenderersFacet = listFacet<MessageRenderer>('message-renderers', 'room', {matches: asks(yes, false), Component: component})

/** A stretch of a text that becomes a link. */
export interface TextLink {
  start: number
  end: number
  href: string
}
/** Makes links of something people write, such as #12 for an issue. */
export interface TextLinks {
  id: string
  /** Where links go in a line of a message. Code and what's a link already are not in it: each is one U+FFFC. */
  find(text: string): readonly TextLink[]
}
export const textLinksFacet = listFacet<TextLinks>('text-links', 'room', {find: asks(list(shape<TextLink>({start: number, end: number, href: text})), [])})

/** Something shown with every message it applies to, such as what it replies to. Return null when
 *  there's nothing to show. `top` and `bottom` are inside the bubble, `below` is under it. */
export interface MessageExtra {
  id: string
  place: 'top' | 'bottom' | 'below'
  Component: ComponentType<{message: Message}>
}
export const messageExtrasFacet = listFacet<MessageExtra>('message-extras', 'room', {place: word('top', 'bottom', 'below'), Component: component})

/** One or several, copied, so that they stay what they were. */
const keys: Check<readonly Keys[]> = value => (Array.isArray(value) ? value as unknown[] : [value]).map(each => {
  if (typeof each !== 'string' || !parseKeys(each)) throw new Error('should be keys, such as Mod+Shift+K')
  return each
})

/** What an action on a message is asked about. */
export interface OnMessage {
  message: Message
  /** In a thread, it's the thread's. */
  chat: ChatApi
}
/** What it can use once someone chose it. */
export interface MessagePlace extends OnMessage {
  /** Puts the text box in a mode, such as replying. */
  compose(mode: ComposerMode): void
}
/** Something people can do. It's described once, and menus, swiping and keys are ways to it. */
export interface Action {
  id: string
  /** What it's done to, which says what it gets. */
  about: 'message'
  label: string
  /** Shown in the colour for things that can't be undone, and after all others. What it asks first is part of `run`. */
  destructive?: boolean
  /** Its place in a menu: right before or after the one with this id. Otherwise they're in the order they were contributed. */
  before?: string
  after?: string
  /** Makes swiping the message to the right do this too, showing this character meanwhile. With
   *  several, the last one that applies wins. */
  swipeIcon?: string
  /** Do this to the message that has the focus. As with a `Shortcut` of the same id, `shortcutKeysFacet` can change them. */
  keys?: Keys | readonly Keys[]
  /** Asked while messages are drawn, so it gets nothing that does something. */
  applies?(at: OnMessage): boolean
  /** Call it with `runAction`. If it rejects, the person sees the reason, except after a swipe. */
  run(at: MessagePlace): void | Promise<void>
}
/** Calls what an extension brings with only these parts, whatever else is there. */
const withOnly = <At extends object, Answer>(parts: readonly (keyof At)[], check: Check<(at: At) => Answer>): Check<(at: At) => Answer> => (value, guard, before) => {
  const call = check(value, guard, before)
  return at => call(Object.fromEntries(parts.map(part => [part, at[part]])) as At)
}
export const actionsFacet = listFacet<Action>('actions', 'room', {
  about: word('message'), label: text, destructive: maybe(flag), before: maybe(text), after: maybe(text), swipeIcon: maybe(text), keys: maybe(keys),
  applies: maybe(withOnly(['message', 'chat'], asks<[OnMessage], boolean>(yes, false))),
  run: withOnly(['message', 'chat', 'compose'], acts as Check<(at: MessagePlace) => Promise<void>>),
})

const isMessage: Check<Message> = value => {
  const {roomId, eventId, senderId} = (value ?? {}) as Partial<Record<keyof Message, unknown>>
  if (![roomId, eventId, senderId].every(part => typeof part === 'string')) throw new Error('should be a message that was sent')
  return value as Message
}
const mention = shape<Mention>({userId: text, text})
/** What an extension may put the text box in. One that's wrong would break the text box each time it's drawn. */
export const composerMode = shape<ComposerMode>({
  id: text, message: isMessage, label: text, quote: maybe(text), replyTo: maybe(isMessage), text: maybe(text), mentions: maybe(list(mention)),
})

/** How a `ComposerMode` with this id sends. Apart from the mode itself, because that's kept when achat closes.
 *  All that's sure about the message by then is who sent it and its `eventId`. */
export interface ComposerModeSender {
  id: string
  send(text: OutgoingText, message: Message, chat: ChatApi): Promise<void>
}
export const composerModesFacet = listFacet<ComposerModeSender>('composer-modes', 'room', {send: acts})

/** Something above the actions in the menu a message opens. */
export interface MessageMenuTop {
  id: string
  applies?(message: Message, chat: ChatApi): boolean
  Component: ComponentType<{message: Message; close: () => void}>
}
export const messageMenuTopFacet = listFacet<MessageMenuTop>('message-menu-top', 'room', {applies: maybe(asks(yes, false)), Component: component})

/** A control in the room's header. Usually a link to a panel (`panelHref`). */
export interface RoomAction {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const roomActionsFacet = listFacet<RoomAction>('room-actions', 'room', {Component: component})

/** Something under the room's header. It may lie over the conversation, but not push it down. */
export interface RoomBanner {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const roomBannersFacet = listFacet<RoomBanner>('room-banners', 'room', {Component: component})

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
export const panelsFacet = listFacet<Panel>('panels', 'room', {title: text, aboutRoom: maybe(flag), fromAbout: maybe(flag), Component: component})

/** A control beside the text box. */
export interface ComposerAction {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const composerActionsFacet = listFacet<ComposerAction>('composer-actions', 'room', {Component: component})

/** Something to send that isn't text, in the menu of the plus beside the text box. It either asks the
 *  device for files, or opens something in place of the menu. */
export type PlusItem = {id: string; label: string; Icon: ComponentType} & (
  /** `accept` is that of a file input. `chat` is the room's or the thread's, wherever the plus is. */
  | {accept: string; onFiles(files: readonly File[], roomId: string, chat: ChatApi): void | Promise<void>}
  | {Component: ComponentType<{roomId: string; onClose: () => void}>}
)
type FixedItem<Part extends string> = Extract<PlusItem, Record<Part, unknown>> & Fixed
const plusItem = {id: text, label: text, Icon: component, fixed: onlyOurs}
export const plusMenuFacet = point<PlusItem & Fixed>('plus-menu', 'room', either('accept',
  exactly<FixedItem<'accept'>>({...plusItem, accept: text, onFiles: acts}),
  exactly<FixedItem<'Component'>>({...plusItem, Component: component})))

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
  trigger: Pick<RegExp, 'exec'>
  suggest(match: RegExpExecArray, roomId: string, chat: ChatApi): Promise<readonly ComposerSuggestion[]>
}
const suggestion = shape<ComposerSuggestion>({
  id: text, label: text, detail: maybe(text), text, mention: maybe(mention),
})
export const composerSuggestersFacet = listFacet<ComposerSuggester>('composer-suggesters', 'room', {trigger: pattern, suggest: finds(list(suggestion))})

/** A line between the conversation and the text box, such as who is typing. Render nothing when there's nothing. */
export interface RoomStatus {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const roomStatusFacet = listFacet<RoomStatus>('room-status', 'room', {Component: component})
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
  /** Where to read and change more about it. Leads there from the list while it's on. */
  about?: {label: string; href: string}
}
export const roomFiltersFacet = listFacet<RoomFilters>('room-filters', 'person', {
  choices: asks(list(shape<RoomFilter>({id: text, label: text, matches: asks(yes, false), about: maybe(shape<{label: string; href: string}>({label: text, href: text}))})), []),
})

/** More results under the rooms that match, while someone types in the search box above the list, or in ⌘K. While they're
 *  still those for other words, they have to be in something with `aria-busy`, so that Enter doesn't take one of them. */
export interface SearchSection {
  id: string
  Component: ComponentType<{query: string}>
}
export const searchSectionsFacet = listFacet<SearchSection>('search-sections', 'person', {Component: component})

/** A screen over the room list, with its own address (`screenHref`), so the back button closes it. */
export interface Screen {
  id: string
  title: string
  Component: ComponentType<{argument: string | null}>
}
export const screensFacet = listFacet<Screen>('screens', 'person', {title: text, Component: component})

/** A button floating over the bottom of the room list, where a thumb reaches. */
export interface RoomListButton {
  id: string
  Component: ComponentType
}
export const roomListButtonsFacet = listFacet<RoomListButton>('room-list-buttons', 'person', {Component: component})

/** A row on the screen "New chat", over the people. It leads somewhere. */
export interface NewChatRow {
  id: string
  label: string
  href: string
  Icon: ComponentType
}
export const newChatRowsFacet = listFacet<NewChatRow>('new-chat-rows', 'person', {label: text, href: text, Icon: component})

/** Something to do with a room, in the menu it opens in the room list. */
export interface RoomMenuItem {
  id: string
  label(room: RoomSummary): string
  destructive?: boolean
  applies?(room: RoomSummary, chat: ChatApi): boolean
  /** If it rejects, the menu shows the reason. */
  run(room: RoomSummary, app: {chat: ChatApi}): void | Promise<void>
}
export const roomMenuFacet = listFacet<RoomMenuItem>('room-menu', 'person', {
  label: asks(text, 'Something an extension adds'), destructive: maybe(flag), applies: maybe(asks(yes, false)), run: acts,
})

/** Something to do with someone in a room, in the menu they open in the list of its people. */
export interface PersonAction {
  id: string
  label(person: RoomPerson, where: PersonPlace): string
  destructive?: boolean
  applies?(person: RoomPerson, where: PersonPlace): boolean
  /** If it rejects, the menu shows the reason. The list follows by itself. */
  run(person: RoomPerson, where: PersonPlace): void | Promise<void>
}
export interface PersonPlace {
  chat: ChatApi
  room: RoomSummary
  /** What you may do there. */
  allowed: Awaited<ReturnType<ChatApi['roomSettings']['allowed']>>
}
export const personActionsFacet = listFacet<PersonAction>('person-actions', 'person', {
  label: asks(text, 'Something an extension adds'), destructive: maybe(flag), applies: maybe(asks(yes, false)), run: acts,
})

/** Something to tell or ask the person, above the room list. Render nothing when there's nothing. */
export interface Notice {
  id: string
  Component: ComponentType
}
export const noticesFacet = listFacet<Notice>('notices', 'person', {Component: component})

/** A part of the Settings screen, for the app as a whole rather than a room. */
export interface Setting {
  id: string
  /** A `SettingsSection`, or null where the setting doesn't apply. It's there only while Settings is
   *  open: what has to go on without that belongs in `backgroundFacet`. What it learns only after it was
   *  drawn goes through `useStill`, or it can push away “Sign out” and all else below it during a tap. */
  Component: ComponentType
}
export const settingsFacet = listFacet<Setting>('settings', 'person', {Component: component})

/** A way to unlock a new device without the recovery key, offered beside it. */
export interface UnlockWay {
  id: string
  label: string
  href: string
  applies(chat: ChatApi): boolean
}
export const unlockWaysFacet = listFacet<UnlockWay>('unlock-ways', 'none', {label: text, href: text, applies: asks(yes, false)})

/** The colours that everything is drawn with (src/styles.css). Not the one of errors, which warnings about trust have, too. */
export const THEME_COLOURS = ['bg', 'panel', 'ink', 'quiet', 'line', 'accent', 'on-accent', 'mine'] as const
/** Such as `#1f5c4d`. One for both, or one for a light and one for a dark screen. */
export type Colour = string | {light: string; dark: string}
/** Other colours, for one room or for all of achat. Where several change the same one, the last wins. */
export interface Theme {
  id: string
  colours: Partial<Record<typeof THEME_COLOURS[number], Colour>>
}
const cssColour: Check<string> = value => {
  // Others can be see-through, or stand for one that's changed as well.
  if (typeof value !== 'string' || !/^#(?:[0-9a-f]{3}){1,2}$/i.test(value)) throw new Error('should be a colour such as “#1f5c4d”')
  return value
}
const colour: Check<Colour> = (value, guard) => (typeof value === 'object' ? exactly<{light: string; dark: string}>({light: cssColour, dark: cssColour})(value, guard) : cssColour(value, guard))
export const themesFacet = listFacet<Theme>('themes', 'room', {
  colours: exactly(Object.fromEntries(THEME_COLOURS.map(name => [name, maybe(colour)])) as Shape<Theme['colours']>) as Check<Theme['colours']>,
})

/** Something over everything else, whatever is on the screen. Render nothing when there's nothing. */
export interface Overlay {
  id: string
  Component: ComponentType
}
export const overlaysFacet = listFacet<Overlay>('overlays', 'person', {Component: component})

/** Hears of messages as they come in. What it hears and what it doesn't: `ChatApi.arrivals`. It gets no chat, because
 *  nobody asked for anything to be sent. One of a room hears of that room, from when the room was first opened. */
export interface NewMessages {
  id: string
  /** `answer` sends words in the same place, marked as sent by an extension: once for each message, within a minute, and
   *  only if the person allowed that for this conversation. Otherwise it rejects. */
  hear(arrival: Arrival, app: {answer(text: string): Promise<void>}): void
}
const hears: Check<NewMessages['hear']> = (value, guard, before) => {
  const hear = asks<Parameters<NewMessages['hear']>, void>(ignored, undefined)(value, guard, before)
  return (arrival, {answer}) => hear(arrival, {answer: guard.answer(arrival, answer)})
}
export const newMessagesFacet = listFacet<NewMessages>('new-messages', 'room', {hear: hears})

/** Work that goes on for as long as someone is signed in, whatever is on the screen. */
export interface BackgroundWork {
  id: string
  /** Returns what ends it. */
  start(chat: ChatApi): () => void
}
export const backgroundFacet = listFacet<BackgroundWork>('background', 'person', {start: asks(asks<[], void>(ignored, undefined), () => {})})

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
  roomId: string | null
  threadId: string | null
  /** The message that has the focus. */
  message: Message | null
  writing: Writing | null
  /** Goes to an address (`src/app/route.ts`), with the focus where someone would write or choose there. */
  open(href: string): void
  /** Opens a sheet. */
  show(sheet: {label: string; wide?: boolean; Component: ComponentType<{close: () => void}>}): void
  compose(mode: ComposerMode): void
  /** Puts words where the cursor is in the text box. */
  write(text: string): void
}
/** For what goes between conversations, or is about all of them. */
export interface MainShortcutPlace extends ShortcutPlace {
  wholeChat: ChatApi
  /** The conversations as the list shows them. */
  rooms: readonly string[]
}

/** The headings in the list of all shortcuts, in this order. */
export const SHORTCUT_GROUPS = ['Getting around', 'On a message', 'Writing', 'Reading'] as const

/** Something that keys do. */
export interface Shortcut<Place extends ShortcutPlace = ShortcutPlace> {
  id: string
  /** What it does, for the list of all shortcuts. */
  label: string
  group?: typeof SHORTCUT_GROUPS[number]
  keys: Keys | readonly Keys[]
  /** Anywhere, if it isn't said, or anywhere in its room for one of a room's extension. `conversation`: only with one open that the
   *  person is in. `writing`: only while its text box has the focus. `message`: only while a message has it. Nowhere else can the
   *  keys be a letter alone. */
  where?: 'conversation' | 'writing' | 'message'
  /** Goes on for as long as the keys are held. */
  repeats?: boolean
  /** Otherwise the keys do what they'd do without this. */
  applies?(place: Place): boolean
  /** If it rejects, the person sees the reason. */
  run(place: Place): void | Promise<void>
}
/** For what an extension brings: only what it may have, and what it opens is guarded too. */
const atPlace = <Answer>(check: Check<(place: ShortcutPlace) => Answer>): Check<(place: ShortcutPlace) => Answer> => (value, guard, before) => {
  const ask = check(value, guard, before)
  return ({chat, roomId, threadId, message, writing, open, show, compose, write}) => ask({
    chat, roomId, threadId, message, writing, open, compose, write,
    show: sheet => show(sheetToShow(sheet, guard)),
  })
}
const sheetToShow = shape<Parameters<ShortcutPlace['show']>[0]>({label: text, wide: maybe(flag), Component: component})
const shortcutParts = {
  label: text, group: maybe(word(...SHORTCUT_GROUPS)), keys, where: maybe(word('conversation', 'writing', 'message')), repeats: maybe(flag),
}
export const shortcutsFacet = listFacet<Shortcut>('shortcuts', 'room', {...shortcutParts, applies: maybe(atPlace(asks(yes, false))), run: atPlace(acts as Check<(place: ShortcutPlace) => Promise<void>>)})

/** Those for getting around, and for all conversations. They work the same in every one, so no extension can take their place or
 *  their keys. They go before all others. */
export interface MainShortcut extends Shortcut<MainShortcutPlace> {
  /** False keeps it out of the list of shortcuts, where another one speaks for it. */
  listed?: boolean
}
export const mainShortcutsFacet = listFacet<MainShortcut>('main-shortcuts', 'none', {...shortcutParts, listed: maybe(flag), applies: maybe(asks(yes, false)), run: acts})

/** Other keys for a shortcut, or for a message action, by its id. An empty list turns it off. An extension of a room can't change
 *  those of a `MainShortcut`. */
export interface ShortcutKeys {
  id: string
  keys: Keys | readonly Keys[]
}
export const shortcutKeysFacet = listFacet<ShortcutKeys>('shortcut-keys', 'room', {keys})

/** Messages are written by others, so a feature can meet content it didn't expect. */
export const judge = (check: () => boolean): boolean => {
  try {
    return check()
  } catch (error) {
    console.warn('A feature couldn’t judge a message or room', error)
    return false
  }
}

export const pickRenderer = (renderers: readonly (MessageRenderer & Fixed)[], message: Message): MessageRenderer | undefined => {
  const matching = renderers.filter(renderer => judge(() => renderer.matches(message)))
  return matching.findLast(({fixed}) => fixed) ?? matching.at(-1)
}

/** Those that apply to a message, room or person. `where` is the chat, and for a person also the room. */
export const pickActions = <Subject, Where, Action extends {applies?(subject: Subject, where: Where): boolean}>(
  actions: readonly Action[], subject: Subject, where: Where,
): readonly Action[] => actions.filter(action => judge(() => action.applies?.(subject, where) ?? true))
