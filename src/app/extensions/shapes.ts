import type {ComponentType} from 'react'
import type {Arrival} from '@/chat/api'

/** What an extension did wrong, in words for the person. */
export class ExtensionError extends Error {}

/** Sends an answer in the name of an extension. `check` throws if that isn't allowed any more. */
export type SendAnswer = (text: string, by: string, check: () => void) => Promise<void>

/** Runs what an extension brought. achat does without whatever fails there. */
export interface Guard {
  /** Its answer, or `otherwise` if it throws, or answers with something that `check` refuses. */
  ask<Answer>(act: () => unknown, check: (answer: unknown) => Answer, otherwise: () => Answer): Answer
  /** Rejects with an `ExtensionError` if it doesn't work. `byPerson` where they asked for it, so that it may send. */
  act(act: () => unknown, byPerson: boolean): Promise<unknown>
  component<Props extends object>(Component: ComponentType<Props>): ComponentType<Props>
  /** The room that it's limited to. Null for a person's own. */
  onlyIn: string | null
  /** What it's called with: only what it may have. `more` takes away more, for what only one point gives. */
  limit(given: readonly unknown[], more?: (each: unknown) => unknown): unknown[]
  /** What it can answer a message with that it heard of, if the person allowed that. The same for all that it brings, and
   *  where it changes what another one hears, it's its own word that goes out. */
  answer(to: Arrival, send: SendAnswer): (text: string) => Promise<void>
  /** A copy of what's there, for the extension to change. Its functions can be called with what the extension got. */
  hand<Item extends object>(original: Item): Item
}

/** Returns what achat can use, guarded where it's code. Throws if it's something else. `before` is what an extension
 *  changes with this, and stands in where the change doesn't work. */
export type Check<Value> = (value: unknown, guard: Guard, before?: unknown) => Value
/** One for each part of a contribution. A part that isn't here doesn't get through, and a missing one is a type error. */
export type Shape<Item> = {[Part in keyof Item]-?: Check<Item[Part]>}

const is = <Value>(what: string, test: (value: unknown) => boolean): Check<Value> => value => {
  if (!test(value)) throw new Error(`should be ${what}`)
  return value as Value
}
export const text = is<string>('text', value => typeof value === 'string')
export const flag = is<boolean>('true or false', value => typeof value === 'boolean')
export const number = is<number>('a number', value => Number.isFinite(value))
/** One of a few words. */
export const word = <Word extends string>(...words: Word[]) => is<Word>(`one of ${words.join(', ')}`, value => words.includes(value as Word))
const code = is<(...given: unknown[]) => unknown>('a function', value => typeof value === 'function' && !(value.prototype as {isReactComponent?: unknown} | undefined)?.isReactComponent)
/** An answer to a question, as JavaScript takes it. A promise would always be a yes. */
export const yes: Check<boolean> = value => {
  if (typeof (value as {then?: unknown} | null | undefined)?.then === 'function') throw new Error('should answer at once')
  return !!value
}
/** For the answer of a function that isn't asked for one. */
export const ignored: Check<void> = value => {
  if (value instanceof Promise) value.catch(error => console.warn('An extension couldn’t do that', error))
}

/** For what only achat itself may say. An extension that changes something can leave it as it is. */
export const onlyOurs = <Value>(value: unknown, _: Guard, before?: unknown): Value | undefined => {
  if (value !== undefined && value !== before) throw new Error('is only for achat itself')
  return value as Value | undefined
}
export const maybe = <Value>(check: Check<Value>): Check<Value | undefined> => (value, guard, before) => (value === undefined ? undefined : check(value, guard, before))
/** For an answer that may be that there's nothing. */
export const orNothing = <Value>(check: Check<Value>): Check<Value | null> => (value, guard, before) => (value === null || value === undefined ? null : check(value, guard, before))
/** Without the items that are no use, so that one mistake doesn't cost all the others. */
export const list = <Item>(check: Check<Item>): Check<readonly Item[]> => (value, guard) => {
  if (!Array.isArray(value)) throw new Error('should be a list')
  return value.flatMap(item => {
    try {
      return [check(item, guard)]
    } catch (error) {
      console.warn('An extension gave something that’s no use', error)
      return []
    }
  })
}
export const component = <Props extends object>(value: unknown, guard: Guard): ComponentType<Props> => guard.component(code(value, guard) as ComponentType<Props>)
/** Only its `exec`, because a badly written one can take forever. */
export const pattern: Check<Pick<RegExp, 'exec'>> = (value, guard) => {
  if (!(value instanceof RegExp)) throw new Error('should be a regular expression')
  const once = new RegExp(value.source, value.flags.replace(/[gy]/g, '')) // with those, it goes on from the last match
  return {exec: words => guard.ask(() => once.exec(words), found => found as RegExpExecArray | null, () => null)}
}

/** A function that achat asks something, while drawing for example. `otherwise` stands in for an answer it can't use. */
export const asks = <Given extends unknown[], Answer>(answer: Check<Answer>, otherwise: Answer): Check<(...given: Given) => Answer> => (value, guard, before) => {
  const ask = code(value, guard)
  return (...given) => guard.ask(() => ask(...guard.limit(given)), found => answer(found, guard), () => (before ? (before as (...given: Given) => Answer)(...given) : otherwise))
}
/** A function that does something because the person wants it. They see it when it fails. */
export const acts: Check<(...given: never[]) => Promise<void>> = (value, guard) => {
  const act = code(value, guard)
  return async (...given) => void await guard.act(() => act(...guard.limit(given)), true)
}
const LONGEST_FIND_MS = 5000
/** A function that finds something out and may take a moment. */
export const finds = <Given extends unknown[], Answer>(answer: Check<Answer>): Check<(...given: Given) => Promise<Answer>> => (value, guard) => {
  const find = code(value, guard)
  return async (...given) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const tooLate = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ExtensionError('That took too long.')), LONGEST_FIND_MS) })
    try {
      return answer(await Promise.race([guard.act(() => find(...guard.limit(given)), false), tooLate]), guard)
    } finally {
      clearTimeout(timer)
    }
  }
}

export const shape = <Item extends object>(parts: Shape<Item>): Check<Item> => (value, guard, before) => {
  if (typeof value !== 'object' || value === null) throw new Error('should be an object')
  const item: Record<string, unknown> = {}
  for (const [part, check] of Object.entries(parts) as [string, Check<unknown>][]) {
    try {
      const checked = check((value as Record<string, unknown>)[part], guard, (before as Record<string, unknown> | undefined)?.[part])
      if (checked !== undefined) item[part] = checked
    } catch (error) {
      throw new Error(`“${part}” ${(error as Error).message}`, {cause: error})
    }
  }
  return item as Item
}
/** Refuses parts that aren't in the shape. For what an author writes: a misspelt one would have no effect, and nobody would know. */
export const exactly = <Item extends object>(parts: Shape<Item>): Check<Item> => (value, guard, before) => {
  const item = shape(parts)(value, guard, before)
  const unknown = Object.keys(value as object).find(part => !(part in parts))
  if (unknown !== undefined) throw new Error(`“${unknown}” isn’t a part of this`)
  return item
}
/** `one` if it has the part `part`, for what comes in two shapes. */
export const either = <One extends object, Other extends object>(part: keyof One & string, one: Check<One>, other: Check<Other>): Check<One | Other> =>
  (value, guard, before) => (value !== null && typeof value === 'object' && part in value ? one : other)(value, guard, before)
