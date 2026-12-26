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

type Wish = Pick<Change, 'id' | 'how'> & {point: Point}
const wishesFacet = defineFacet<Wish>({id: 'changes'})

type Effect = (act: () => unknown, deps?: React.DependencyList) => void
/** React as extensions get it: an effect that fails ends the extension, not achat. */
const reactFor = (guard: ExtensionGuard) => {
  const guarded = (use: typeof React.useEffect): Effect => (act, deps) => use(() => guard.effect(act), deps)
  return {...React, useEffect: guarded(React.useEffect), useLayoutEffect: guarded(React.useLayoutEffect), useInsertionEffect: guarded(React.useInsertionEffect)}
}

/** What an extension is called with. There's nothing else that it could import. */
const offer = (kind: Kind, guard: ExtensionGuard) => {
  const closed = (name: string) => () => {
    throw new Error(POINTS[name].openTo === 'person' ? `Only your own extensions can use ${name}, not those of a conversation.` : `No extension can use ${name}.`)
  }
  return {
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
      useChatData(chat => select(guard.limit([chat])[0] as ChatApi), deps),
    panelHref,
  }
}

/** Asks an extension what it brings, and makes sure that achat can use it. Throws, in words for its author, if not. */
export const bring = (extension: Extension, kind: Kind, guard: ExtensionGuard, tell: Change['tell']): Brought => {
  if (typeof extension !== 'function') throw new Error('Its default export isn’t a function.')
  const found = resolveAppRuntimeSync(extension(offer(kind, guard)), {overrides: new Map()})
  const contributions = Object.entries(POINTS).filter(([, point]) => isOpen(point, kind)).flatMap(([name, point]) => found.contributions(point).map(contribution => {
    try {
      return {...contribution, tell, value: point.check(contribution.value, guard)}
    } catch (error) {
      throw new Error(`${name}: ${(error as Error).message}`, {cause: error})
    }
  }))
  const changes = found.contributions(wishesFacet).map(({value}) => ({...value, guard, tell}))
  if (!contributions.length && !changes.length) throw new Error('It adds nothing that achat knows.')
  return {contributions, changes}
}
