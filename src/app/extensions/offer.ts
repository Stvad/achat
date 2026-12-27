import * as React from 'react'
import type {ChatApi} from '@/chat/api'
import {defineFacet, type AppExtension} from '@/facets/facet.js'
import {resolveAppRuntimeSync} from '@/facets/resolveAppRuntime.js'
import {useChatData} from '../context'
import * as extensionPoints from '../extensionPoints'
import type {OpenTo, Point} from '../extensionPoints'
import {panelHref} from '../route'
import type {Brought, Change, Kind} from './layers'
import type {ExtensionGuard} from './guard'

export type Extension = (achat: ReturnType<typeof offer>) => AppExtension

const isPoint = (value: unknown): value is Point => typeof value === 'object' && value !== null && 'openTo' in value
/** Every extension point, by the name it has in the code. */
export const POINTS: Readonly<Record<string, Point>> = Object.fromEntries(Object.entries(extensionPoints as Record<string, unknown>).filter((entry): entry is [string, Point] => isPoint(entry[1])))
export const isOpen = ({openTo}: Point, kind: Kind) => openTo === 'room' || openTo === kind

type Points = typeof extensionPoints
type OfferedPoints = {[Name in keyof Points as Points[Name] extends {openTo: OpenTo} ? Name : never]: Points[Name]}

/** Points that became another one, by their old names, with what to write instead. */
const MOVED: Readonly<Record<string, string>> = {
  messageActionsFacet: 'actionsFacet, with about: \'message\'. Its functions get one object: ({message, chat, compose})',
}

type Wish = Pick<Change, 'id' | 'how'> & {point: Point}
const wishesFacet = defineFacet<Wish>({id: 'changes'})

type Effect = (act: () => unknown, deps?: React.DependencyList) => void
/** React as extensions get it: an effect that fails ends the extension, not achat, and so does a hook in the wrong place. */
const reactFor = (guard: ExtensionGuard) => {
  const guarded = (use: typeof React.useEffect): Effect => (act, deps) => use(() => guard.effect(act), deps)
  const effects = {useEffect: guarded(React.useEffect), useLayoutEffect: guarded(React.useLayoutEffect), useInsertionEffect: guarded(React.useInsertionEffect)}
  const elements = {
    createElement: ((type: React.ElementType, props: Record<string, unknown> | null, ...children: React.ReactNode[]) => React.createElement(type, typeof type === 'string' ? withHandlers(guard, props) : props, ...children)) as typeof React.createElement,
    cloneElement: ((element: React.ReactElement, props: Record<string, unknown>, ...children: React.ReactNode[]) => React.cloneElement(element, typeof element.type === 'string' ? withHandlers(guard, props) ?? undefined : props, ...children)) as typeof React.cloneElement,
  }
  const parts = Object.entries({...React, ...elements, ...effects} as Record<string, unknown>)
  return Object.fromEntries(parts.map(([name, part]) => [name, /^use/.test(name) ? hookFor(guard, part as (...given: unknown[]) => unknown) : part])) as Omit<typeof React, keyof typeof effects> & typeof effects
}
/** What a person does, unlike `onLoad` or `onScroll`. Not `onSubmit`, `onChange` or `onInput`: the browser takes these for
 *  real also when code caused them, such as with `requestSubmit()`. A click on the form's button is one. */
const BY_PERSON = /^on(Click|DoubleClick|ContextMenu|Key\w+|Paste|Drop|Pointer(Down|Up)|Mouse(Down|Up)|Touch(Start|End))(Capture)?$/
const withHandlers = (guard: ExtensionGuard, props: Record<string, unknown> | null | undefined) => props && Object.fromEntries(Object.entries(props).map(([name, value]) =>
  [name, typeof value === 'function' && BY_PERSON.test(name) ? (...given: unknown[]) => guard.handle(() => (value as (...given: unknown[]) => unknown)(...given)) : value]))
/** React would take it for a hook of achat's component that is asking, and that one would never draw again. */
const hookFor = <Given extends unknown[], Answer>(guard: ExtensionGuard, use: (...given: Given) => Answer) => (...given: Given): Answer => {
  if (guard.isAsked()) throw new Error('Hooks, such as useState and useChatData, work only in a component.')
  return use(...given)
}

/** What an extension is called with. There's nothing else that it could import. */
const offer = (kind: Kind, guard: ExtensionGuard) => {
  const closed = (name: string) => () => {
    throw new Error(POINTS[name].openTo === 'person' ? `Only your own extensions can use ${name}, not those of a conversation.` : `No extension can use ${name}.`)
  }
  const moved = (name: string, instead: string) => {
    const tell = () => { throw new Error(`${name} is now ${instead}.`) }
    return {get id() { return tell() }, of: tell}
  }
  return {
    ...Object.fromEntries(Object.entries(MOVED).map(([name, instead]) => [name, moved(name, instead)])),
    ...Object.fromEntries(Object.entries(POINTS).map(([name, point]) => [name, isOpen(point, kind) ? point : {...point, of: closed(name)}])) as unknown as OfferedPoints,
    /** Changes what's there under this id. `how` gets it and returns what should be there instead, or null for nothing. */
    change: <Item extends {id: string}>(point: Point<Item>, id: string, how: (original: Item) => unknown) => {
      const found = Object.entries(POINTS).find(([, each]) => each.id === point?.id)
      if (!found) throw new Error(`There’s nothing to change “${id}” in.`)
      if (!isOpen(found[1], kind)) closed(found[0])()
      if (typeof id !== 'string' || typeof how !== 'function') throw new Error('A change needs an id and a function.')
      return wishesFacet.of({point: found[1], id, how: how as Change['how']})
    },
    React: reactFor(guard),
    /** Reads from the chat, and draws again when it changes. As in our own features (`src/app/context.tsx`). */
    useChatData: <T,>(select: (chat: ChatApi) => T, deps: readonly unknown[]): T =>
      hookFor(guard, useChatData<T>)(chat => select(guard.limit([chat])[0] as ChatApi), deps),
    panelHref,
  }
}

/** Asks an extension what it brings, and makes sure that achat can use it. Throws, in words for its author, if not. */
export const bring = (extension: Extension, kind: Kind, guard: ExtensionGuard, tell: Change['tell'], rooms: readonly string[] | null = null): Brought => {
  if (typeof extension !== 'function') throw new Error('Its default export isn’t a function.')
  const found = resolveAppRuntimeSync(extension(offer(kind, guard)), {overrides: new Map()})
  const contributions = Object.entries(POINTS).filter(([, point]) => isOpen(point, kind)).flatMap(([name, point]) => found.contributions(point).map(contribution => {
    try {
      return {...contribution, tell, value: point.check(contribution.value, guard)}
    } catch (error) {
      throw new Error(`${name}: ${(error as Error).message}`, {cause: error})
    }
  }))
  if (kind === 'person' && rooms) { // these aren't read inside a room
    for (const [name, point] of Object.entries(POINTS)) if (point.openTo === 'person' && found.contributions(point).length) tell(`${name} has an effect only in all of achat, not in one conversation.`)
  }
  const changes = found.contributions(wishesFacet).map(({value}) => ({...value, guard, tell}))
  if (!contributions.length && !changes.length) throw new Error('It adds nothing that achat knows.')
  return {contributions, changes}
}
