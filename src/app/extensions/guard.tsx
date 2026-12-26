import {Component as Base, createElement, type ComponentType, type ReactNode} from 'react'
import type {ChatApi} from '@/chat/api'
import {onlyRoom, wholeOf, type RoomChat} from '@/chat/oneRoom'
import type {Guard} from './shapes'

/** For one answer, such as the links in a line of a message. Anything sensible takes far less. */
const SLOWEST_MS = 200
/** Once can be the computer's fault. */
const SLOW_TIMES = 2

/** Tells when what's inside can't be drawn, and draws nothing until it's gone. */
class Watched extends Base<{onBroken: (error: unknown) => void; children: ReactNode}, {broken: boolean}> {
  state = {broken: false}
  static getDerivedStateFromError = () => ({broken: true})
  componentDidCatch(error: unknown) { this.props.onBroken(error) }
  render = () => (this.state.broken ? null : this.props.children)
}

const isChat = (value: object): value is ChatApi | RoomChat => 'sendText' in value && 'messages' in value
/** Changes the chat in what a function is called with: as an argument, or as the `chat` of one. */
const withChat = (given: readonly unknown[], change: (chat: ChatApi) => ChatApi | RoomChat): unknown[] => given.map(each => {
  if (typeof each !== 'object' || each === null) return each
  if (isChat(each)) return change(each as ChatApi)
  const {chat} = each as {chat?: unknown}
  return typeof chat === 'object' && chat !== null && isChat(chat) ? {...each, chat: change(chat as ChatApi)} : each
})

/**
 * Stands between achat and what one extension brought. A room's extension gets only that room of the chat.
 *
 * `watched` runs its code with a note of it, in case it never comes back. That covers what achat calls, and the
 * component it draws, but not what those start by themselves, such as a timer.
 */
export const createGuard = ({roomId, watched, onSlow, onBroken}: {
  roomId: string | null
  watched: <Answer>(act: () => Answer) => Answer
  onSlow: () => void
  onBroken: (error: unknown) => void
}): Guard => {
  let slow = 0
  const limit = (given: readonly unknown[]) => (roomId === null ? [...given] : withChat(given, chat => onlyRoom(chat, roomId)))
  return {
    limit,
    ask: (act, check, otherwise) => {
      if (slow >= SLOW_TIMES) return otherwise
      const started = performance.now()
      try {
        return check(watched(act))
      } catch (error) {
        console.warn('An extension couldn’t answer', error)
        return otherwise
      } finally {
        if (performance.now() - started > SLOWEST_MS && ++slow === SLOW_TIMES) onSlow()
      }
    },
    act: async act => {
      try {
        return await watched(act)
      } catch (error) {
        console.warn('An extension couldn’t do that', error)
        throw new Error('That comes from an extension, and it didn’t work.', {cause: error})
      }
    },
    component: <Props extends object>(Component: ComponentType<Props>) => {
      const isClass = !!(Component.prototype as {isReactComponent?: unknown} | undefined)?.isReactComponent
      // Called rather than created, so that the note is there while it runs. Its hooks become those of `Inside`.
      const Inside: ComponentType<Props> = isClass ? Component : (props: Props) => watched(() => (Component as (props: Props) => ReactNode)(props))
      return props => <Watched onBroken={onBroken}>{createElement(Inside as ComponentType<object>, props)}</Watched>
    },
    hand: original => Object.fromEntries(Object.entries(original).map(([part, value]) => {
      const isAct = typeof value === 'function' && !/^[A-Z]/.test(part)
      return [part, isAct ? (...given: unknown[]) => (value as (...given: unknown[]) => unknown)(...withChat(given, wholeOf)) : value]
    })) as typeof original,
  }
}
