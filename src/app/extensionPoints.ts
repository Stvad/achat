import type {ComponentType} from 'react'
import type {Arrival, ChatApi, Happening, Mention, Message, OutgoingText, RoomPerson, RoomSummary, WaitingInvitation} from '@/chat/api'
import {dedupById, defineFacet, type Facet} from '@/facets/facet.js'
import type {ComposerMode} from './composers'
import {unreadable} from './contrast'
import type {Layers} from './extensions/layers'
import {acts, asks, component, either, exactly, finds, flag, ignored, list, maybe, number, onlyOurs, orNothing, pattern, shape, text, word, yes, type Check, type Shape} from './extensions/shapes'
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
  /** Also for a person's own extension that's only for some rooms, though it isn't drawn inside them. */
  isReadPerRoom?: true
  check: Check<Item>
  /** Where who may use a contribution depends on what it's about. Then `openTo` is for the most open ones. */
  byAbout?: Readonly<Record<string, {openTo: OpenTo}>>
  /** What else an extension needs to know of one that it changes. `handed` is the guarded copy. */
  toHand?(handed: Record<string, unknown>): Record<string, unknown>
}
/** Two are the same only if they're also about the same. */
export const keyOf = ({id, about}: {id: string; about?: unknown}): string => (typeof about === 'string' ? `${about}/${id}` : id)
export const openToOf = ({openTo, byAbout}: Pick<Point, 'openTo' | 'byAbout'>, {about}: {id: string; about?: unknown}): OpenTo =>
  (byAbout ? byAbout[about as string]?.openTo ?? 'none' : openTo)

/** Those with an id, or all of them, or all of a kind. Two actions can have the same id if they're about something else. */
export type Which = string | {about: string}
export const ALL = '*'
export interface Wish {
  point: Pick<Point, 'id' | 'check' | 'openTo' | 'byAbout' | 'toHand'>
  which: Which
  how: (original: object) => unknown
}
/** Not a point: what's in it is applied to the points. */
export const wishesFacet = defineFacet<Wish>({id: 'wishes'})
/** Changes what another feature contributes: puts something around it, or takes it away with null. It counts wherever that's
 *  used. Those of features are made first, in their order, then those of extensions (`src/app/extensions/layers.ts`). `how` is
 *  asked once for each, so it should depend on nothing else. It can say which kind it gets, such as `MessageAction`. */
export const change = <All extends {id: string}, Item extends All = All>(point: Point<All>, which: Which, how: (original: Item) => Item | null, options?: {precedence?: number}) =>
  wishesFacet.of({point: point as unknown as Point, which, how: how as unknown as Wish['how']}, options)
const point = <Item extends {id: string}>(id: string, openTo: OpenTo, check: Check<Item>, more: Pick<Point<Item>, 'byAbout' | 'toHand'> = {}): Point<Item> => {
  const facet = defineFacet<Item>({id, combine: dedupById<Item>(id, keyOf)})
  // A contribution has the whole point, or nobody could tell from it who may use that.
  const made: Point<Item> = {...facet, ...more, openTo, check, of: (value, options) => ({...facet.of(value, options), facet: made})}
  return made
}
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
  /** How many pixels wide the bubble gets at most, its padding included. For what has a width of its own, such as a picture: a
   *  caption then wraps instead of making the bubble wider. Less than 14rem counts as that, so that there are a few words in each line. */
  bubbleWidth?(message: Message): number | null
}
export const messageRenderersFacet = listFacet<MessageRenderer>('message-renderers', 'room', {matches: asks(yes, false), Component: component, bubbleWidth: maybe(asks(orNothing(number), null))})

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

/** What a stretch of code is, which decides its colour. `added` and `removed` are lines of a diff. */
export type CodeColour = 'comment' | 'keyword' | 'string' | 'number' | 'name' | 'type' | 'added' | 'removed'
export interface CodePart {
  start: number
  end: number
  colour: CodeColour
}
/** Colours the blocks of code in messages. */
export interface CodeColours {
  id: string
  /** What isn't in the answer stays plain. `language` is what the sender called it, such as `js`. Without a name for it, nobody is
   *  asked. With no parts, the next one is: the one contributed last comes first.
   *  So to keep a language plain, `change` the one that colours it. */
  find(code: string, language: string): Promise<readonly CodePart[]>
}
const codePart = shape<CodePart>({start: number, end: number, colour: word('comment', 'keyword', 'string', 'number', 'name', 'type', 'added', 'removed')})
export const codeColoursFacet = listFacet<CodeColours>('code-colours', 'room', {find: finds(list(codePart))})

/** Something shown with every message it applies to, such as what it replies to. Return null when
 *  there's nothing to show. `top` and `bottom` are inside the bubble, `below` is under it.
 *
 *  `beside` is left of what others wrote, only where there's more than one of them: once for each group of messages, at its
 *  first. It's 30 px wide, and as long as anything is there, all messages of others keep that free.
 *  Extensions can put anything there, so only the name above the message is achat's own word on who wrote it. */
export interface MessageExtra {
  id: string
  place: 'top' | 'bottom' | 'below' | 'beside'
  Component: ComponentType<{message: Message}>
}
export const messageExtrasFacet = listFacet<MessageExtra>('message-extras', 'room', {place: word('top', 'bottom', 'below', 'beside'), Component: component})

/** A small sign that says how something is, such as ✓ for a message that was sent. */
export interface Mark {
  icon: string | IconOutline
  /** Says it in words, to a screen reader and under a mouse. */
  label: string
  /** In the colour that stands out, instead of a quiet one. */
  isStrong?: boolean
}
const characterOrIcon: Check<string | IconOutline> = (value, guard) => (typeof value === 'object' ? exactly<IconOutline>({path: text}) : text)(value, guard)
const mark = exactly<Mark>({icon: characterOrIcon, label: text, isStrong: maybe(flag)})
/** Something short after the time of a message, such as whether the other one has read it. Of several, all show. */
export interface MessageMark {
  id: string
  mark(message: Message): Mark | null
  /** The id of an action about the message, which pressing it does. */
  action?: string
}
export const messageMarksFacet = listFacet<MessageMark>('message-marks', 'room', {mark: asks(orNothing(mark), null), action: maybe(text)})

/** A reason to begin a new group of messages, with a space above it and the name again. Another person or day always does,
 *  and so does the line above new messages: nobody's words may stand under somebody else's name. */
export interface MessageGroups {
  id: string
  /** `previous` is by the same person, on the same day. */
  begins(previous: Message, message: Message): boolean
}
export const messageGroupsFacet = listFacet<MessageGroups>('message-groups', 'room', {begins: asks(yes, false)})

/** A stretch of a line that achat says. What others chose, such as a name, has to be `theirs`: it's shown in quotes, so that
 *  nobody takes it for achat's own words. */
export type LinePart = string | {theirs: string}
/** What the quiet line between messages says of one kind of thing that happened. Without any for it, that kind isn't shown. */
export interface HappeningWords {
  id: Happening['kind']
  /** Gets several if they were in a row and one sentence can say them: people who joined, or whom the same person removed. */
  say(happened: readonly Happening[]): readonly LinePart[]
}
const linePart: Check<LinePart> = (value, guard) => (typeof value === 'string' ? value : shape<{theirs: string}>({theirs: text})(value, guard))
const KINDS = {called: 1, joined: 1, unclear: 1, left: 1, removed: 1, banned: 1, named: 1, encrypted: 1} satisfies Record<Happening['kind'], 1>
export const happeningWordsFacet = point<HappeningWords & Fixed>('happening-words', 'room', exactly<HappeningWords & Fixed>({
  id: word(...Object.keys(KINDS) as Happening['kind'][]), say: asks(list(linePart), []), fixed: onlyOurs,
}))

/** One or several, copied, so that they stay what they were. */
const keys: Check<readonly Keys[]> = value => (Array.isArray(value) ? value as unknown[] : [value]).map(each => {
  if (typeof each !== 'string' || !parseKeys(each)) throw new Error('should be keys, such as Mod+Shift+K')
  return each
})

/** The text box, while someone writes in it. */
export interface Writing {
  text: string
  /** What's selected. The same where only the cursor is. */
  start: number
  end: number
  /** The `ComposerMode` it's in. */
  mode: string | null
}
/** What an action is about, and with that what it's asked about: whether it applies, and its words. Asked while things are
 *  drawn, so there's nothing in here that does something. In a thread, `chat` is the thread's. */
export interface Subjects {
  /** In its menu, or the one that has the focus. */
  message: {message: Message; chat: ChatApi}
  /** While the text box has the focus. */
  writing: {writing: Writing; roomId: string; threadId: string | null; chat: ChatApi}
  /** The conversation on the screen, if the person is in it. */
  openRoom: {roomId: string; threadId: string | null; chat: ChatApi}
  /** Any conversation, in the menu it opens in the list. With keys, it's the one on the screen. */
  room: {room: RoomSummary; chat: ChatApi}
  /** Someone in a room, in the menu they open in the list of its people. */
  person: {
    person: RoomPerson
    room: RoomSummary
    /** What you may do there. */
    allowed: Awaited<ReturnType<ChatApi['roomSettings']['allowed']>>
    chat: ChatApi
  }
  /** Nothing of these: for what goes between conversations, or is about all of them. `rooms` are those that the list shows. */
  app: {roomId: string | null; threadId: string | null; rooms: readonly string[]; chat: ChatApi}
}
export type About = keyof Subjects

export interface SheetToShow {
  label: string
  wide?: boolean
  Component: ComponentType<{close: () => void}>
}
interface Anywhere {
  /** Goes to an address (`src/app/route.ts`). With keys, the focus goes where someone would write or choose there. */
  open(href: string): void
  show(sheet: SheetToShow): void
}
interface InConversation extends Anywhere {
  /** Puts the text box in a mode, such as replying. */
  compose(mode: ComposerMode): void
  /** Puts words where the cursor is in the text box. */
  write(text: string): void
}
/** What it can use besides, once someone chose it. */
export interface Means {
  message: InConversation
  writing: InConversation & {
    /** Changes what's written and selected. Undo takes it back, as if it had been typed. */
    rewrite(next: Pick<Writing, 'text' | 'start' | 'end'>): void
  }
  openRoom: InConversation
  room: object
  person: object
  app: Anywhere
}
export type Place<Of extends About> = Subjects[Of] & Means[Of]

/** Something people can do. It's described once, and menus, swiping and keys are ways to it. */
export interface ActionOn<Of extends About> {
  id: string
  /** It stays what it is when an extension changes the action. */
  about: Of
  label: string | ((at: Subjects[Of]) => string)
  /** Shown in the colour for things that can't be undone, and after all others. What it asks first is part of `run`. */
  destructive?: boolean
  /** Its place in a menu and in ⌘K: right before or after the one with this id. Otherwise they're in the order they were contributed. */
  before?: string
  after?: string
  /** Where it would be no use, or something else speaks for it: a menu, the list of shortcuts, or what ⌘K finds (`jump`). */
  notIn?: readonly ('menu' | 'shortcuts' | 'jump')[]
  /** Other words that ⌘K finds it by. */
  searchWords?: string
  applies?(at: Subjects[Of]): boolean
  /** Call it with `runAction`. If it rejects, the person sees the reason, except after a swipe. */
  run(at: Place<Of>): void | Promise<void>
}
/** The headings in the list of all shortcuts, in this order. */
export const SHORTCUT_GROUPS = ['Getting around', 'On a message', 'On a conversation', 'Writing', 'Reading'] as const
interface WithKeys {
  /** `shortcutKeysFacet` can give it others. A letter alone does something only on a message that has the focus. Of two with the same
   *  keys, those that are `fixed` go first, and then the one contributed later. Where it doesn't apply, the keys do what they'd do without it. */
  keys?: Keys | readonly Keys[]
  /** Goes on for as long as the keys are held. */
  repeats?: boolean
  /** What the list of shortcuts says instead of `label`, where there's more to know about its keys. */
  listedAs?: string
  /** Its heading there, if it isn't the usual one for what it's about. */
  group?: typeof SHORTCUT_GROUPS[number]
}
/** Always the same words, because there's a list of all shortcuts, and nothing there that they're about. */
type Named<Of extends About> = Omit<ActionOn<Of>, 'label'> & {label: string}
/** The outline of an icon, filled in the colour of the text: the `d` of an SVG path in a square of 24 by 24. */
export interface IconOutline {
  readonly path: string
}
export interface MessageAction extends Named<'message'>, WithKeys {
  /** Makes swiping the message to the right do this too, showing this character or icon meanwhile. With
   *  several, the last one that applies wins. */
  swipeIcon?: string | IconOutline
  /** Tapping the message twice does this too, with a finger. With several, the last one that applies wins. A mouse selects a word
   *  that way, so give it `keys` or `inBar` as well if it matters there. */
  byDoubleTap?: boolean
  /** Puts it into the bar at a message under a mouse, too, as this character or icon. Only for what people do all the time: the bar lies
   *  over what's around the message. The order is that of the menu. */
  inBar?: string | IconOutline
}
export interface WritingAction extends Named<'writing'>, WithKeys {}
export interface OpenRoomAction extends Named<'openRoom'>, WithKeys {}
export interface RoomAction extends ActionOn<'room'>, WithKeys {}
export type PersonAction = ActionOn<'person'>
export interface AppAction extends Named<'app'>, WithKeys {
  /** Its keys work while a menu or a sheet is open, too, and leave that open. */
  overSheets?: boolean
}
export type Action = MessageAction | WritingAction | OpenRoomAction | RoomAction | PersonAction | AppAction

/** Calls what an extension brings with only these parts, whatever else is there. */
const withOnly = <At extends object, Answer>(parts: readonly string[], check: Check<(at: At) => Answer>): Check<(at: At) => Answer> => (value, guard, before) => {
  const call = check(value, guard, before)
  return at => call(Object.fromEntries(parts.map(part => [part, (at as Record<string, unknown>)[part]])) as At)
}
/** Words, or a function that gives them. If that one can't, it's what was there before. */
const words = <At extends object>(parts: readonly string[]): Check<string | ((at: At) => string)> => (value, guard, before) => {
  if (typeof value !== 'function') return text(value, guard)
  const otherwise = typeof before === 'string' ? before : 'Something an extension adds'
  return withOnly<At, string>(parts, asks(text, otherwise))(value, guard, typeof before === 'function' ? before : undefined)
}
/** An extension gets the words of what it changes as a function, so that one change fits all kinds. Where they're always the same, it
 *  also reads as those words. */
const asWords = (label: unknown): unknown => {
  if (typeof label === 'function') return Object.assign((at: unknown) => (label as (at: unknown) => unknown)(at), {toString: () => { throw new Error('Its words depend on what it’s about, so call “label” with that.') }})
  return Object.assign(() => label, {toString: () => label})
}
/** For an action whose words are always the same. A function is asked for them once. */
const sameWords: Check<string> = (value, guard) => (typeof value === 'function' ? guard.ask(() => (value as (at: object) => unknown)({}), answer => text(answer, guard), () => { throw new Error('should be text, or give one') }) : text(value, guard))
/** `asked` and `chosen` name what an extension's action gets. A new part of `Subjects` or `Means` isn't theirs before it's named. */
const actionOn = <Of extends About>(about: Of, asked: readonly (keyof Subjects[Of] & string)[], chosen: readonly (keyof Means[Of] & string)[] = []) => ({
  id: text, fixed: onlyOurs, about: word(about), label: words<Subjects[Of]>(asked), destructive: maybe(flag), before: maybe(text), after: maybe(text), notIn: maybe(list(word('menu', 'shortcuts', 'jump'))), searchWords: maybe(text),
  applies: maybe(withOnly<Subjects[Of], boolean>(asked, asks(yes, false))),
  run: withOnly([...asked, ...chosen], acts as Check<(at: Place<Of>) => Promise<void>>),
} as Shape<ActionOn<Of> & Fixed>)
const withKeys: Shape<WithKeys> = {keys: maybe(keys), repeats: maybe(flag), listedAs: maybe(text), group: maybe(word(...SHORTCUT_GROUPS))}
const IN_CONVERSATION = ['open', 'show', 'compose', 'write'] as const
/** Who may use an action, and what it has to be, by what it's about. What's `fixed` is only for achat itself: getting around works the
 *  same in every conversation, so no extension can take its place or its keys. */
const ACTIONS: {readonly [Of in About]: {openTo: OpenTo; check: Check<Extract<Action, {about: Of}> & Fixed>}} = {
  message: {openTo: 'room', check: exactly<MessageAction & Fixed>({...actionOn('message', ['message', 'chat'], IN_CONVERSATION), ...withKeys, label: sameWords, swipeIcon: maybe(characterOrIcon), byDoubleTap: maybe(flag), inBar: maybe(characterOrIcon)})},
  writing: {openTo: 'room', check: exactly<WritingAction & Fixed>({...actionOn('writing', ['writing', 'roomId', 'threadId', 'chat'], [...IN_CONVERSATION, 'rewrite']), ...withKeys, label: sameWords})},
  openRoom: {openTo: 'room', check: exactly<OpenRoomAction & Fixed>({...actionOn('openRoom', ['roomId', 'threadId', 'chat'], IN_CONVERSATION), ...withKeys, label: sameWords})},
  room: {openTo: 'person', check: exactly<RoomAction & Fixed>({...actionOn('room', ['room', 'chat']), ...withKeys})},
  person: {openTo: 'person', check: exactly<PersonAction & Fixed>(actionOn('person', ['person', 'room', 'allowed', 'chat']))},
  // Not `rooms`: what the list shows right now, filters and all, is only for going up and down in it.
  app: {openTo: 'person', check: exactly<AppAction & Fixed>({...actionOn('app', ['roomId', 'threadId', 'chat'], ['open', 'show']), ...withKeys, overSheets: onlyOurs, label: sameWords})},
}
const isAbout = word(...Object.keys(ACTIONS) as About[])

export const actionsFacet = point<Action & Fixed>('actions', 'room', (value, guard, before) => {
  const {about} = shape<{about: About}>({about: isAbout})(value, guard)
  // Without `applies` it always did, so that's what counts if the changed one can't answer.
  const checked = ACTIONS[about].check(value, guard, before && {applies: () => true, ...before}) as AppAction & Fixed
  // What achat says about its keys goes with achat's words.
  const {label, listedAs} = (before ?? {}) as Partial<AppAction>
  if (typeof label === 'string' && checked.label !== label && checked.listedAs === listedAs) delete checked.listedAs
  return checked
}, {byAbout: ACTIONS, toHand: handed => ({...handed, label: asWords(handed.label)})})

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

/** What an extension may show in a sheet. */
export const sheetToShow = shape<SheetToShow>({label: text, wide: maybe(flag), Component: component})

/** How a `ComposerMode` with this id sends. Apart from the mode itself, because that's kept when achat closes.
 *  All that's sure about the message by then is who sent it and its `eventId`. */
export interface ComposerModeSender {
  id: string
  send(text: OutgoingText, message: Message, chat: ChatApi): Promise<void>
}
export const composerModesFacet = listFacet<ComposerModeSender>('composer-modes', 'room', {send: acts})

/** Gives other words for what somebody typed, such as → for ->, when it's sent as a message or an answer. While they differ, the text
 *  box shows what will be sent, with a way to send it as typed. Not asked for changes to a message, or for words beside a file.
 *  Several go one after the other. Empty words, and an `@room` that wasn't typed, don't count. */
export interface BeforeSending {
  id: string
  /** Asked again with each letter, always with the whole text. So give the same words for the same text. */
  words(typed: string, at: {roomId: string; threadId: string | null; isAnswer: boolean}): string
}
export const beforeSendingFacet = Object.assign(listFacet<BeforeSending>('before-sending', 'person', {words: asks(text, '')}), {isReadPerRoom: true} as const)

/** Goes along with a text that somebody sends, such as the preview of a link in it. Asked right when it goes, so it can only give what's here by
 *  then. Not for changes to a message. */
export interface SentAlong {
  id: string
  add(body: string, at: TextBox): Pick<OutgoingText, 'linkPreview'>
  /** The last text got out. If it doesn't, its words come back into the box. */
  sent(at: TextBox): void
}
const ours: Check<never> = value => value as never
export const sentAlongFacet = listFacet<SentAlong>('sent-along', 'none', {add: ours, sent: ours})

/** A site that answers questions about its pages with JSON, for the previews of links that one sends. achat reads the page itself of any other, if the
 *  site lets other pages do that, and most don't. The answer has to allow it, too (CORS). */
export interface LinkSite {
  id: string
  /** Matched against the whole address. */
  pattern: Pick<RegExp, 'exec'>
  /** What to ask instead. `$1` stands for the first part in brackets of `pattern`, and `$url` for the whole address. */
  ask: string
  /** Where in the answer each of these is, such as `owner.avatar_url`. */
  title?: string
  description?: string
  picture?: string
}
export const linkSitesFacet = listFacet<LinkSite>('link-sites', 'person', {pattern, ask: text, title: maybe(text), description: maybe(text), picture: maybe(text)})

/** Something at the beginning of the bar at a message under a mouse, before its actions (`inBar`), such as a few emoji. Only for what an
 *  action can't be: buttons that depend on the message. Return null when there's nothing. */
export interface MessageBarStart {
  id: string
  Component: ComponentType<{message: Message}>
}
export const messageBarFacet = listFacet<MessageBarStart>('message-bar', 'room', {Component: component})

/** Something above the actions in the menu a message opens. */
export interface MessageMenuTop {
  id: string
  applies?(message: Message, chat: ChatApi): boolean
  Component: ComponentType<{message: Message; close: () => void}>
}
export const messageMenuTopFacet = listFacet<MessageMenuTop>('message-menu-top', 'room', {applies: maybe(asks(yes, false)), Component: component})

/** A control in the room's header. Usually a link to a panel (`panelHref`). */
export interface HeaderControl {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const roomActionsFacet = listFacet<HeaderControl>('room-actions', 'room', {Component: component})
/** The same in the header of an open thread, where `useChat` is the thread's. */
export const threadActionsFacet = listFacet<HeaderControl>('thread-actions', 'room', {Component: component})

/** Something short on the way back from a chat to the list, where the list isn't in sight, such as how much waits there. Of several
 *  that have something to say, the last one shows. It's for what's outside of the chat, so a chat's own extensions can't use it. */
export interface BackSign {
  id: string
  /** Asked again after every change. `text` has room for three characters, and is cut off after that, and `label` says it to a screen reader. */
  sign(roomId: string, chat: ChatApi): {text: string; label: string} | null
}
export const backSignsFacet = listFacet<BackSign>('back-signs', 'person', {sign: asks(orNothing(shape<{text: string; label: string}>({text, label: text})), null)})

/** What a button over the end of a conversation knows of it. In a thread, `chat` is the thread's. At an older place
 *  (`chat.around.here`) it's that one's, `away` is always true, and nothing is `below`, in `mentions` or `skipped`: what's new isn't in that list. */
export interface TimelineNow {
  chat: ChatApi
  roomId: string
  /** The newest message isn't on the screen. */
  away: boolean
  /** Somebody followed a quote, and there's a way back to where they were. */
  canGoBack: boolean
  /** Messages of others further down that this person hasn't got to yet. */
  below: readonly Message[]
  /** Mentions of them that haven't been on the screen, in order. Also further up, if they jumped past one. */
  mentions: readonly Message[]
  /** Unread messages of others that they jumped over. They stay unread until somebody scrolls through them or goes to the newest. */
  skipped: readonly Message[]
}
export interface TimelineWays {
  /** Says that all before it is done, too, except `mentions`. */
  goToNewest(): void
  goBack(): void
  /** To one of `below` or `mentions`, or another that's loaded. */
  goTo(message: Message): void
  /** To any message of the room, by the server's id: also one that isn't loaded, or that's in a thread. `goBack` leads back from there.
   *  What's unread before it stays so. Always gives true: it used to refuse, and extensions may still ask. */
  goToId(eventId: string): Promise<boolean>
}
/** Beside each other in the lower right corner, over the messages, and never over a warning above or below them. They're in the
 *  order they were contributed, and the last one is in the corner. */
export interface TimelineButton {
  id: string
  /** Asked again after every change, and while somebody scrolls. Null when there's no use for it. `text` is a sign or two words, and
   *  is cut off after that. `label` says to a screen reader what it does. `count` is a number on it if it isn't 0, up to 99, and `hasDot` a dot if it is. */
  show(at: TimelineNow): {text: string; label: string; count?: number; hasDot?: boolean} | null
  /** If it rejects, the person sees the reason. */
  run(at: TimelineNow & TimelineWays): void | Promise<void>
}
export const timelineButtonsFacet = listFacet<TimelineButton>('timeline-buttons', 'room', {
  show: asks(orNothing(shape<{text: string; label: string; count?: number; hasDot?: boolean}>({text, label: text, count: maybe(number), hasDot: maybe(flag)})), null), run: acts,
})

/** Something under the room's header. It may lie over the conversation, but not push it down. */
export interface RoomBanner {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const roomBannersFacet = listFacet<RoomBanner>('room-banners', 'room', {Component: component})

/** Something under the room's header that stays there, such as what's pinned. The conversation gets that much less room, so it should
 *  be one line. */
export interface RoomLine {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const roomLinesFacet = listFacet<RoomLine>('room-lines', 'room', {Component: component})

/** A screen over the conversation, with its own address, so the phone's back button closes it. */
export interface Panel {
  id: string
  title: string
  /** Opens when the room's name in the header is tapped. The last one that says so wins. */
  aboutRoom?: boolean
  /** The page about the room links to it, by its title. */
  fromAbout?: boolean
  /** On a wide screen it's beside the conversation, which can be read and written in meanwhile. Otherwise it covers that. */
  beside?: boolean
  /** The `id` of the page that this one belongs to, such as the list that a photo is opened from. Closing it leads back there. */
  under?: string
  /** `onClose` goes back to the conversation, or to the page `under` this, as the button at the top does. */
  Component: ComponentType<{roomId: string; argument: string | null; onClose: () => void}>
}
export const panelsFacet = listFacet<Panel>('panels', 'room', {title: text, aboutRoom: maybe(flag), fromAbout: maybe(flag), beside: maybe(flag), under: maybe(text), Component: component})

/** A control beside the text box. */
export interface ComposerAction {
  id: string
  Component: ComponentType<{roomId: string}>
}
export const composerActionsFacet = listFacet<ComposerAction>('composer-actions', 'room', {Component: component})

/** Where someone writes: in a room, or in a thread, whose `chat` has only that. */
export interface TextBox {
  roomId: string
  chat: ChatApi
}
/** What waits unsent beside the text, such as files. When a chat goes on in a new room, this takes it to the text box there. */
export interface Carrier {
  id: string
  carry(from: TextBox, to: TextBox): Promise<void>
}
export const carriersFacet = listFacet<Carrier>('carriers', 'none', {carry: acts})

/** Something to send that isn't text, in the menu of the plus beside the text box. It either asks the
 *  device for files, or opens something in place of the menu, or does an action. */
export type PlusItem = {id: string; label: string; Icon: ComponentType} & (
  /** `accept` is that of a file input. `chat` is the room's or the thread's, wherever the plus is. */
  | {accept: string; onFiles(files: readonly File[], roomId: string, chat: ChatApi): void | Promise<void>}
  | {Component: ComponentType<{roomId: string; onClose: () => void}>}
  /** The id of an action about `openRoom`. */
  | {does: string}
)
type FixedItem<Part extends string> = Extract<PlusItem, Record<Part, unknown>> & Fixed
const plusItem = {id: text, label: text, Icon: component, fixed: onlyOurs}
export const plusMenuFacet = point<PlusItem & Fixed>('plus-menu', 'room', either('accept',
  exactly<FixedItem<'accept'>>({...plusItem, accept: text, onFiles: acts}),
  either('does', exactly<FixedItem<'does'>>({...plusItem, does: text}), exactly<FixedItem<'Component'>>({...plusItem, Component: component}))))

/** Something to offer while writing, such as people's names after an @. */
export interface ComposerSuggestion {
  id: string
  label: string
  detail?: string
  /** Takes the place of what `trigger` matches once it's picked, which can be more letters than it was found for. */
  text: string
  /** Whom it stands for. `mention.text` must be part of `text`. */
  mention?: Mention
  /** Taken by itself once someone has typed what it's for, instead of being offered. Undo gives back what they typed. */
  atOnce?: boolean
}
export interface ComposerSuggester {
  id: string
  /** Matched against the text before the cursor, so it should end in `$`. */
  trigger: Pick<RegExp, 'exec'>
  suggest(match: RegExpExecArray, roomId: string, chat: ChatApi): Promise<readonly ComposerSuggestion[]>
}
const suggestion = shape<ComposerSuggestion>({
  id: text, label: text, detail: maybe(text), text, mention: maybe(mention), atOnce: maybe(flag),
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
  /** Of those, the ones that come after the others. Low priority stays apart. */
  isLast?(room: RoomSummary): boolean
  /** Where to read and change more about it. Leads there from the list while it's on. */
  about?: {label: string; href: string}
}
export const roomFiltersFacet = listFacet<RoomFilters>('room-filters', 'person', {
  choices: asks(list(shape<RoomFilter>({id: text, label: text, matches: asks(yes, false), isLast: maybe(asks(yes, false)), about: maybe(shape<{label: string; href: string}>({label: text, href: text}))})), []),
})

/** More results under the rooms that match, while someone types in the search box above the list, or in ⌘K. While they're
 *  still those for other words, they have to be in something with `aria-busy`, so that Enter doesn't take one of them. */
export interface SearchSection {
  id: string
  Component: ComponentType<{query: string}>
}
export const searchSectionsFacet = listFacet<SearchSection>('search-sections', 'person', {Component: component})

/** A screen with its own address (`screenHref`), so the back button closes it. It lies over the room list. */
export interface Screen {
  id: string
  title: string
  /** Has the place of a conversation instead, beside the room list, for what needs room to read or to work on. */
  wide?: boolean
  Component: ComponentType<{argument: string | null}>
}
export const screensFacet = listFacet<Screen>('screens', 'person', {title: text, wide: maybe(flag), Component: component})

/** What a room says under its name in the list, in one line. The label is bold, with a colon after it. */
export interface RoomWords {
  /** Before everything else, such as ✓ for a message of one's own. */
  mark?: Mark
  label?: string
  text: string
}
/** Something it can say there, or null. Of those that say something, the last one counts. Not asked where somebody was invited, or
 *  hasn't sent something, such as a draft: they have to see that. It's asked when the row is drawn, which is when something about the
 *  room changes. */
export interface RoomWordsSource {
  id: string
  words(at: {room: RoomSummary; isOpen: boolean}): RoomWords | null
}
const roomWords: Check<RoomWords | null> = (value, guard) => (value === null || value === undefined ? null : exactly<RoomWords>({mark: maybe(mark), label: maybe(text), text})(value, guard))
export const roomWordsFacet = Object.assign(listFacet<RoomWordsSource>('room-words', 'person', {words: asks(roomWords, null)}), {isReadPerRoom: true} as const)

/** Something short at the end of a room's row in the list, before how much is unread, such as a heart for a new reaction. Of several, all show. */
export interface RoomSign {
  id: string
  /** Asked when the row is drawn, as with `RoomWordsSource`. `text` is a sign or two, and `label` says it to a screen reader. */
  sign(at: {room: RoomSummary; isOpen: boolean}): {text: string; label: string} | null
}
export const roomSignsFacet = Object.assign(listFacet<RoomSign>('room-signs', 'person', {sign: asks(orNothing(shape<{text: string; label: string}>({text, label: text})), null)}), {isReadPerRoom: true} as const)

/** A button at the top of the room list, left of the settings wheel. There's room for one or two, 44 px wide (`.icon-button`). */
export interface ListHeaderControl {
  id: string
  Component: ComponentType
}
export const listHeaderFacet = listFacet<ListHeaderControl>('list-header', 'person', {Component: component})

/** A button floating over the bottom of the room list, where a thumb reaches. */
export interface RoomListButton {
  id: string
  Component: ComponentType
}
export const roomListButtonsFacet = listFacet<RoomListButton>('room-list-buttons', 'person', {Component: component})

/** A row on the screen "New chat", over the people. Its id is that of an action about `app`, which has the words and does it.
 *  `href` is where that leads, for another tab. */
export interface NewChatRow {
  id: string
  href: string
  Icon: ComponentType
}
export const newChatRowsFacet = listFacet<NewChatRow>('new-chat-rows', 'person', {href: text, Icon: component})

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

/** The colours that everything is drawn with (src/styles.css). Not those of warnings and other small signs, which achat picks to fit (src/app/signs.ts). */
export const THEME_COLOURS = ['bg', 'panel', 'ink', 'quiet', 'line', 'accent', 'on-accent', 'mine'] as const
/** Such as `#1f5c4d`. One for both, or one for a light and one for a dark screen. */
export type Colour = string | {light: string; dark: string}
/** Other colours, for one room or for all of achat. Where several change the same one, the last wins. What's written
 *  has to stay readable: together with what it leaves as it is, one that doesn't is refused (src/app/contrast.ts). */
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
const colours = exactly(Object.fromEntries(THEME_COLOURS.map(name => [name, maybe(colour)])) as Shape<Theme['colours']>) as Check<Theme['colours']>
export const themesFacet = listFacet<Theme>('themes', 'room', {
  colours: (value, guard) => {
    const checked = colours(value, guard)
    const problem = unreadable(checked)
    if (problem) throw new Error(`can’t stay like that: ${problem}`)
    return checked
  },
})

/** Something over everything else, whatever is on the screen. Render nothing when there's nothing. */
export interface Overlay {
  id: string
  Component: ComponentType
}
export const overlaysFacet = listFacet<Overlay>('overlays', 'person', {Component: component})

/** Hears of messages as they come in. What it hears and what it doesn't: `ChatApi.arrivals`. It gets no chat, because
 *  nobody asked for anything to be sent. One of a room hears of that room and its
 *  threads, from when the room was first opened. */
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

/** Which invitations are accepted without asking. One yes is enough. Asked again whenever something changes. */
export interface AcceptedInvitations {
  id: string
  accepts(invitation: WaitingInvitation, chat: ChatApi): boolean
}
/** Only for achat itself: extensions change things only when the person pressed something. */
export const acceptedInvitationsFacet = listFacet<AcceptedInvitations>('accepted-invitations', 'none', {accepts: asks(yes, false)})

/** Work that goes on for as long as someone is signed in, whatever is on the screen. */
export interface BackgroundWork {
  id: string
  /** Returns what ends it. `points` is for work that has to do with what's contributed for each room. Only what's `fixed` can use it:
   *  extensions don't get it, so what they put something around wouldn't either. */
  start(chat: ChatApi, points: Contributed): () => void
}
/** What's contributed, for work outside of React. */
export interface Contributed extends Pick<Layers, 'read' | 'broughtBy'> {
  /** Also when what's `waiting` changes. */
  subscribe(listener: () => void): () => void
  /** The person's own extensions, by key, that they have on for this room and that don't run: they're still starting, or something is
   *  wrong with them. */
  waiting(roomId: string): readonly string[]
}
const starts: Check<BackgroundWork['start']> = (value, guard, before) => {
  const start = asks<[ChatApi], () => void>(asks<[], void>(ignored, undefined), () => {})(value, guard, before)
  return chat => start(chat)
}
export const backgroundFacet = listFacet<BackgroundWork>('background', 'person', {start: starts})

/** How notifications about a room look. The service worker shows them (public/sw.js), and can't run extensions: it gets these words. */
export interface NotificationLook {
  /** Only who and where, or only that something came. Never more than what the person chose for all. */
  show?: 'name' | 'nothing'
  /** Without a sound. It still shows. */
  silent?: boolean
  /** An emoji or up to two letters, in place of the room's picture. */
  sign?: string
  /** In place of the room's name. What's below it then says who wrote. */
  title?: string
}
/** Asked for each room, again when something about the room changes, and only while achat is open. Of several, the one that shows least
 *  counts, it's silent if one says so, and otherwise the last one counts. */
export interface NotificationLooks {
  id: string
  /** Null, or no answer, if it wants nothing. If it can't say, let it fail: then what it said last goes on. That's what undefined means
   *  to who asks, because the guard gives it for one that failed. */
  look(room: RoomSummary): NotificationLook | null | undefined
}
const [SEEN, LONGEST_SIGN, LONGEST_TITLE] = [/[^\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u, 40, 200]
const sign: Check<string> = (value, guard) => {
  const letters = text(value, guard).trim()
  if (!SEEN.test(letters) || letters.length > LONGEST_SIGN || [...new Intl.Segmenter().segment(letters)].length > 2) throw new Error('should be an emoji, or one or two letters')
  return letters
}
const shortTitle: Check<string> = (value, guard) => [...text(value, guard)].slice(0, LONGEST_TITLE).join('')
/** Each part by itself: a sign that's no use mustn't cost the wish to show nothing. */
const notificationLook: Check<NotificationLook> = (value, guard) => {
  // An answer that comes later would seem to want nothing.
  if (typeof value !== 'object' || Array.isArray(value) || 'then' in value!) throw new Error('should be an object, and at once')
  const {show, ...given} = value as Record<string, unknown>
  const part = <Value>(name: string, check: Check<Value>): Value | undefined => {
    if (given[name] === undefined || given[name] === null) return undefined
    try {
      return check(given[name], guard)
    } catch (error) {
      console.warn(`“${name}” ${(error as Error).message}`)
      return undefined
    }
  }
  return {
    // Whatever else it is was meant to hide something, as in public/sw.js.
    show: show === undefined || show === null || show === 'message' ? undefined : show === 'name' ? 'name' : 'nothing',
    silent: part('silent', flag), sign: part('sign', sign), title: part('title', shortTitle),
  }
}
export const notificationLooksFacet = Object.assign(listFacet<NotificationLooks>('notification-looks', 'person', {look: asks<[RoomSummary], NotificationLook | null | undefined>(orNothing(notificationLook), undefined)}), {isReadPerRoom: true} as const)

/** Other keys for an action, by its id. None if the list is empty. An extension of a room can't change those of one that's `fixed`,
 *  or that it couldn't change itself. */
export interface ShortcutKeys {
  id: string
  keys: Keys | readonly Keys[]
}
export const shortcutKeysFacet = listFacet<ShortcutKeys>('shortcut-keys', 'room', {keys})

/** Messages are written by others, so a feature can meet content it didn't expect. */
const answered = <Answer>(ask: () => Answer, otherwise: Answer): Answer => {
  try {
    return ask()
  } catch (error) {
    console.warn('A feature couldn’t judge a message or room', error)
    return otherwise
  }
}
export const judge = (check: () => boolean): boolean => answered(check, false)

export const pickRenderer = (renderers: readonly (MessageRenderer & Fixed)[], message: Message): MessageRenderer | undefined => {
  const matching = renderers.filter(renderer => judge(() => renderer.matches(message)))
  return matching.findLast(({fixed}) => fixed) ?? matching.at(-1)
}
export const bubbleWidth = (renderer: MessageRenderer | undefined, message: Message): number | null => answered(() => renderer?.bubbleWidth?.(message) ?? null, null)
