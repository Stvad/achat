import {createElement, Suspense, type ComponentType, type ReactNode} from 'react'
import type {ChatApi} from '@/chat/api'
import {onlyByTap, onlyRoom, onlyRooms, Refusal, takeOff, type Around, type Pass, type RoomChat} from '@/chat/oneRoom'
import {Boundary} from '../Boundary'
import {composerMode, sheetToShow} from '../extensionPoints'
import {answerOnce} from './answering'
import {ExtensionError, type Check, type Guard} from './shapes'

/** It says that it was an extension. With several in between, once is enough. */
class SaidAlready extends ExtensionError {}
/** What went wrong, as the extension says. Not all of it, because it can be anything. */
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 200)

/** What a person does on purpose. Moving the mouse or getting the focus isn't that. */
const TAPS = ['click', 'dblclick', 'contextmenu', 'keydown', 'keyup', 'keypress', 'paste', 'drop', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend']
/** False while something goes on that code made happen, such as with `button.click()`. The browser knows. */
const isReal = () => window.event?.isTrusted !== false
const isTap = () => window.event !== undefined && isReal() && TAPS.includes(window.event.type)
/** True while an extension by itself calls what it changed. That can be another one's, which would take the call for achat's. */
let isByCode = false
const byCode = <Answer,>(is: boolean, act: () => Answer): Answer => {
  const before = isByCode
  isByCode ||= is
  try {
    return act()
  } finally {
    isByCode = before
  }
}

/** What an extension hands to these is drawn, wherever it got them. */
const CHECKED: Readonly<Record<string, Check<unknown>>> = {compose: composerMode, show: sheetToShow}

/** For one answer, such as the links in a line of a message. Anything sensible takes far less. */
const SLOWEST_MS = 200
/** Once can be the computer's fault. */
const SLOW_TIMES = 2
/** So long after a tap it can still begin to send something. Otherwise one that never ends would be a tap for good. */
const TAP_MS = 60_000
/** What comes within this counts as at once. */
const AT_ONCE_MS = 1000

/** How long each extension has taken so far, while several questions count as one. */
let together: Map<object, number> | null = null
/** For many questions at once, such as whether each action applies: one after the other, quick answers add up, too. */
export const askTogether = <Answer,>(ask: () => Answer, times = new Map<object, number>()): Answer => {
  const before = together
  together ??= times
  try {
    return ask()
  } finally {
    together = before
  }
}

/** The same for what comes by itself, many at once or none for long, such as new messages. */
export const createTogether = () => {
  let [began, times] = [-Infinity, new Map<object, number>()]
  return <Answer,>(ask: () => Answer): Answer => {
    const now = performance.now()
    if (now - began > AT_ONCE_MS) [began, times] = [now, new Map()]
    return askTogether(ask, times)
  }
}

const isChat = (value: object): value is ChatApi | RoomChat => 'sendText' in value && 'messages' in value
/** Changes the chat in what a function is called with: as an argument, or as the `chat` of one. */
const withChat = (given: readonly unknown[], change: (chat: ChatApi) => ChatApi | RoomChat): unknown[] => given.map(each => {
  if (typeof each !== 'object' || each === null) return each
  if (isChat(each)) return change(each as ChatApi)
  const {chat} = each as {chat?: unknown}
  return typeof chat === 'object' && chat !== null && isChat(chat) ? {...each, chat: change(chat as ChatApi)} : each
})

/** The conversations that something is about which one of achat's functions is called with: by itself, or as a part of one object. */
const roomsIn = (given: readonly unknown[]): readonly string[] => given.flatMap(each => {
  if (typeof each === 'string') return each.startsWith('!') && given.some(other => typeof other === 'object' && other !== null && isChat(other)) ? each : []
  if (typeof each !== 'object' || each === null) return []
  const {room, message, mode} = each as {room?: unknown; message?: unknown; mode?: {message?: unknown}}
  return [each, room, message, mode?.message].flatMap(about => {
    const {roomId, id} = (about ?? {}) as {roomId?: unknown; id?: unknown}
    return [roomId, typeof id === 'string' && id.startsWith('!') ? id : null].filter(part => typeof part === 'string')
  })
})

/**
 * Stands between achat and what one extension brought. With `onlyIn`, it gets only that much of the chat.
 *
 * `watched` runs its code with a note of it, in case it never comes back. That covers what achat calls, the
 * components that it hands over, and their effects, but not what those start by themselves, such as a timer.
 */
export const createGuard = ({onlyIn, isOn = () => true, answersAs = () => null, watched, tell, onSlow, onBroken}: {
  /** The room whose extension it is, or the rooms that one of a person's own is for. Null for all. */
  onlyIn: string | readonly string[] | null
  /** Once it's off, what it started can go on, but it can't send any more. */
  isOn?: () => boolean
  /** Its name if it may answer by itself in that room, or null. */
  answersAs?: (roomId: string) => string | null
  watched: <Answer>(act: () => Answer) => Answer
  /** Says what it did that has no effect, for the person and the author. */
  tell: (problem: string) => void
  onSlow: () => void
  onBroken: (error: unknown) => void
}): Guard & {
  /** For an effect of one of its components. React would let one that fails take down what's around it. */
  effect: (act: () => unknown) => (() => void) | undefined
  /** For what one of its elements does when it's tapped or typed in. */
  handle: (act: () => unknown) => unknown
  /** Whether it's being asked something. Its hooks would then become those of whatever is drawing. */
  isAsked: () => boolean
} => {
  let slow = 0
  let isInside = false
  let isAsked = false
  /** What the person asked for and is still going on, by when they did. */
  const taps = new Set<{at: number}>()
  const beginTap = () => {
    const tap = {at: performance.now()}
    taps.add(tap)
    return () => void taps.delete(tap)
  }
  const isActing = () => [...taps].some(({at}) => performance.now() - at < TAP_MS)
  /** What it sent because of that. The person should hear when it fails, also if the extension doesn't wait for it. */
  let sending: Promise<unknown>[] = []
  /** Whose code runs, and how long the extension's has. What it calls of achat's, or of another one's, is not its fault, unless
   *  it does so again and again. */
  let isTheirs = false
  let since = 0
  let theirTime = 0
  /** Of achat's, or of another one's, since achat last called the extension. */
  const called = new Set<unknown>()
  const running = <Answer,>(theirs: boolean, act: () => Answer): Answer => {
    const before = isTheirs
    const turnTo = (next: boolean) => {
      const now = performance.now()
      if (isTheirs) theirTime += now - since
      since = now
      isTheirs = next
    }
    turnTo(theirs)
    try {
      return act()
    } finally {
      turnTo(before)
    }
  }
  /** What it was called with, by what it really got. */
  const wholes = new WeakMap<object, unknown>()
  /** By what it heard of. */
  const answers = new WeakMap<object, (text: string) => Promise<void>>()
  const limitedChats = new WeakMap<object, object>()
  /** Lets it begin to send only while something goes on that the person asked for, and not for long. The browser's own idea of that
   *  (`userActivation`) lasts for seconds after any tap, wherever it was. */
  const pass: Pass = send => {
    if (!isOn()) throw new ExtensionError('This extension is off.')
    if (isActing()) {
      const sent = send()
      sending.push(sent)
      sent.catch(() => {}) // or the browser would complain, too
      return sent
    }
    tell('It tried to send or change something by itself. That works only when you tap or press something.')
    throw new ExtensionError('An extension can send or change something only in what an action or an event such as onClick runs, or before the promise that returns is done, and within a minute. Not in onSubmit, onChange or onInput, which code can cause, too.')
  }
  const here = (chat: ChatApi) => (onlyIn === null ? chat : typeof onlyIn === 'string' ? onlyRoom(chat, onlyIn) : onlyRooms(chat, onlyIn))
  const saying = <Answer,>(act: () => Answer): Answer => {
    const say = (error: unknown) => {
      if (error instanceof Refusal) tell(error.message)
      throw error
    }
    try {
      const found = act()
      return found instanceof Promise ? found.catch(say) as Answer : found
    } catch (error) {
      return say(error)
    }
  }
  /** A chat that it has kept ends with it, also when it goes on for other conversations. */
  const around: Around = call => {
    if (!isOn()) throw new ExtensionError('This extension is off.')
    return saying(call)
  }
  const checkRooms = (given: readonly unknown[]) => {
    if (onlyIn !== null && !roomsIn(given).every(id => (typeof onlyIn === 'string' ? id === onlyIn : onlyIn.includes(id)))) saying(() => { throw new Refusal('This extension can’t reach another conversation.') })
  }
  const byTap = (only: ChatApi | RoomChat): ChatApi | RoomChat => {
    const known = limitedChats.get(only) as RoomChat | undefined
    if (known) return known
    const limited = onlyByTap(only, pass, around)
    limitedChats.set(only, limited)
    return limited
  }
  /** Also when its code calls achat's, and that calls its code again: then the outer one speaks for both. */
  const run = <Answer,>(act: () => Answer, onTook: (ms: number) => void = () => {}): Answer => {
    if (isInside) return running(true, act)
    const before = theirTime
    called.clear()
    isInside = true
    try {
      return watched(() => running(true, act))
    } finally {
      isInside = false
      onTook(theirTime - before)
    }
  }
  const attempt = (act: () => unknown) => {
    try {
      return run(act)
    } catch (error) {
      onBroken(error)
    }
  }
  const guard: Guard = {
    limit: (given, more = each => each) => withChat(given, chat => byTap(here(chat))).map((each, i) => {
      const checked = Object.entries(CHECKED).flatMap(([name, check]) => {
        const act = (each as Record<string, unknown> | null | undefined)?.[name]
        return typeof act === 'function' ? [[name, (given: unknown) => act(check(given, guard)) as unknown] as const] : []
      })
      const theirs = more(checked.length ? {...each as object, ...Object.fromEntries(checked)} : each)
      if (typeof theirs === 'object' && theirs !== null && theirs !== given[i]) wholes.set(theirs, given[i])
      return theirs
    }),
    ask: (act, check, otherwise) => {
      if (slow >= SLOW_TIMES) return otherwise()
      const wasAsked = isAsked
      isAsked = true
      try {
        return check(run(act, ms => {
          const all = ms + (together?.get(called) ?? 0)
          together?.set(called, all > SLOWEST_MS ? 0 : all)
          if (all > SLOWEST_MS && ++slow === SLOW_TIMES) onSlow()
        }))
      } catch (error) {
        console.warn('An extension couldn’t answer', error)
        return otherwise()
      } finally {
        isAsked = wasAsked
      }
    },
    act: async (act, asked) => {
      const byPerson = asked && !isByCode && isReal() // without an event, achat calls it, some time after a tap
      const sent: Promise<unknown>[] = []
      const endTap = byPerson ? beginTap() : () => {}
      if (byPerson) sending = sent
      try {
        const done = await run(act)
        await Promise.all(sent)
        return done
      } catch (error) {
        if (error instanceof SaidAlready) throw error
        console.warn('An extension couldn’t do that', error)
        throw new SaidAlready(`That comes from an extension, and it didn’t work. It says: “${reasonOf(error)}”`, {cause: error})
      } finally {
        endTap()
      }
    },
    component: <Props extends object>(Component: ComponentType<Props>) => {
      // Called rather than created, so that the note is there while it runs. Its hooks become those of `Inside`.
      const Inside = (props: Props) => run(() => (Component as (props: Props) => ReactNode)(props))
      // Without a place to wait of its own, one that waits for something would hold up all of achat.
      return props => <Boundary fallback={null} onBroken={onBroken}><Suspense fallback={null}>{createElement(Inside as ComponentType<object>, props)}</Suspense></Boundary>
    },
    answer: (to, send) => {
      const known = answers.get(to) ?? answerOnce(to, send, {answersAs: roomId => (isOn() ? answersAs(roomId) : null), tell})
      answers.set(to, known)
      return known
    },
    // achat's own code gets the whole chat back, but it's still the extension that calls it, so nothing more without a tap.
    hand: original => Object.fromEntries(Object.entries(original).map(([part, value]) => {
      if (/^[A-Z]/.test(part) && value) return [part, onlyIn === null ? value : (props: object) => {
        checkRooms([props])
        return createElement(value as ComponentType<object>, props)
      }]
      if (typeof value !== 'function') return [part, value]
      const theirs = (chat: ChatApi) => (isActing() ? takeOff(chat, pass) : byTap(takeOff(chat, pass)))
      return [part, (...given: unknown[]) => {
        checkRooms(given)
        const isAgain = called.has(value)
        called.add(value)
        return running(isAgain, () => byCode(!isActing(), () => (value as (...given: unknown[]) => unknown)(...withChat(given.map(each => wholes.get(each as object) ?? each), theirs))))
      }]
    })) as typeof original,
  }
  return {
    ...guard,
    isAsked: () => isAsked,
    handle: act => {
      if (!isTap()) return run(act) // its own code can call it, too
      const endTap = beginTap()
      sending = []
      let goesOn = false
      try {
        const doing = run(act)
        if (!(doing instanceof Promise)) return doing
        goesOn = true
        return doing.finally(endTap)
      } finally {
        if (!goesOn) endTap()
      }
    },
    effect: act => {
      const end = attempt(act)
      return typeof end === 'function' ? () => void attempt(end as () => unknown) : undefined
    },
  }
}
export type ExtensionGuard = ReturnType<typeof createGuard>
