import type {ComponentType} from 'react'

/** Runs what an extension brought. achat does without whatever fails there. */
export interface Guard {
  /** Its answer, or `otherwise` if it throws, or answers with something that `check` refuses. */
  ask<Answer>(act: () => unknown, check: (answer: unknown) => Answer, otherwise: Answer): Answer
  /** Rejects with words for the person if it doesn't work. */
  act(act: () => unknown): Promise<unknown>
  component<Props extends object>(Component: ComponentType<Props>): ComponentType<Props>
  /** What it's called with: only what it may have. */
  limit(given: readonly unknown[]): unknown[]
  /** A copy of what's there, for the extension to change. Its functions can be called with what the extension got. */
  hand<Item extends object>(original: Item): Item
}

/** Returns what achat can use, guarded where it's code. Throws if it's something else. */
export type Check<Value> = (value: unknown, guard: Guard) => Value
/** One for each part of a contribution. A part that isn't here doesn't get through, and a missing one is a type error. */
export type Shape<Item> = {[Part in keyof Item]-?: Check<Item[Part]>}

const is = <Value>(what: string, test: (value: unknown) => boolean): Check<Value> => value => {
  if (!test(value)) throw new Error(`should be ${what}`)
  return value as Value
}
export const text = is<string>('text', value => typeof value === 'string')
export const flag = is<boolean>('true or false', value => typeof value === 'boolean')
export const number = is<number>('a number', value => Number.isFinite(value))
export const pattern = is<RegExp>('a regular expression', value => value instanceof RegExp)
/** One of a few words. */
export const word = <Word extends string>(...words: Word[]) => is<Word>(`one of ${words.join(', ')}`, value => words.includes(value as Word))
const code = is<(...given: unknown[]) => unknown>('a function', value => typeof value === 'function')

export const maybe = <Value>(check: Check<Value>): Check<Value | undefined> => (value, guard) => (value === undefined ? undefined : check(value, guard))
export const list = <Item>(check: Check<Item>): Check<readonly Item[]> => (value, guard) => {
  if (!Array.isArray(value)) throw new Error('should be a list')
  return value.map(item => check(item, guard))
}
export const component = <Props extends object>(value: unknown, guard: Guard): ComponentType<Props> => guard.component(code(value, guard) as ComponentType<Props>)
/** For the answer of a function that isn't asked for one. */
export const ignored: Check<void> = () => undefined

/** A function that achat asks something, while drawing for example. `otherwise` stands in for an answer it can't use. */
export const asks = <Given extends unknown[], Answer>(answer: Check<Answer>, otherwise: Answer): Check<(...given: Given) => Answer> => (value, guard) => {
  const ask = code(value, guard)
  return (...given) => guard.ask(() => ask(...guard.limit(given)), found => answer(found, guard), otherwise)
}
/** A function that does something because the person wants it. They see it when it fails. */
export const acts: Check<(...given: never[]) => Promise<void>> = (value, guard) => {
  const act = code(value, guard)
  return async (...given) => void await guard.act(() => act(...guard.limit(given)))
}
/** A function that finds something out and may take a while. */
export const finds = <Given extends unknown[], Answer>(answer: Check<Answer>): Check<(...given: Given) => Promise<Answer>> => (value, guard) => {
  const find = code(value, guard)
  return async (...given) => answer(await guard.act(() => find(...guard.limit(given))), guard)
}

export const shape = <Item extends object>(parts: Shape<Item>): Check<Item> => (value, guard) => {
  if (typeof value !== 'object' || value === null) throw new Error('should be an object')
  const item: Record<string, unknown> = {}
  for (const [part, check] of Object.entries(parts) as [string, Check<unknown>][]) {
    try {
      const checked = check((value as Record<string, unknown>)[part], guard)
      if (checked !== undefined) item[part] = checked
    } catch (error) {
      throw new Error(`“${part}” ${(error as Error).message}`, {cause: error})
    }
  }
  return item as Item
}
/** The first that has the part `part`, for what comes in several shapes. */
export const either = <One extends object, Other extends object>(part: keyof One & string, one: Check<One>, other: Check<Other>): Check<One | Other> =>
  (value, guard) => (value !== null && typeof value === 'object' && part in value ? one : other)(value, guard)
