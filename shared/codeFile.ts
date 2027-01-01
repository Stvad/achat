// The code of an extension that's too long for a message goes as a file. What stands for it in a message, for achat and for the Worker.
import {UNSEEN} from './extension'

/** In the message of a file: what extension is in it, as `{hash, name}`. Whoever sent it can claim anything, so what's in the file is compared with this. */
export const IN_FILE = 'dev.achat.extension.file'
export const CODE_TYPE = 'text/javascript'

/** In bytes. Showing all of the code of 2 MB takes about a second on a slow phone, once (docs/decisions/0018-everything-can-be-changed.md). */
export const MOST_IN_FILE = 3_000_000
/** Each is shown by its name, in an element of its own. With 20,000, WebKit takes seconds, and with 100,000 it hangs. */
const MOST_UNSEEN = 10_000
/** A browser lays out no more than 33,554,432 px, 1.7 million lines. What comes after that on the page couldn't be reached, such as “Turn off”. */
const MOST_LINES = 100_000

export const sizeOf = (text: string): number => new TextEncoder().encode(text).length
const inMB = (bytes: number) => `${(Math.ceil(bytes / 100_000) / 10).toLocaleString('en')} MB`
/** Throws if nobody could look through this code. So it's never turned on, and never sent. */
export const checkReadable = (source: string): void => {
  const size = sizeOf(source)
  if (size > MOST_IN_FILE) throw new Error(`This is too long: ${inMB(size)}, and ${inMB(MOST_IN_FILE)} is the most.`)
  let lines = 1
  for (let at = source.indexOf('\n'); at >= 0; at = source.indexOf('\n', at + 1)) lines++
  if (lines > MOST_LINES) throw new Error(`This has more than ${MOST_LINES.toLocaleString('en')} lines, so nobody could read it.`)
  const unseen = source.matchAll(UNSEEN)
  let count = 0
  while (!unseen.next().done) if (++count > MOST_UNSEEN) throw new Error(`This has more than ${MOST_UNSEEN.toLocaleString('en')} characters that can’t be seen, so nobody could read it.`)
}

export const isHash = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
/** Nothing that could lead to another address. */
export const isFileAddress = (value: unknown): value is string => typeof value === 'string' && /^mxc:\/\/[a-z0-9][a-z0-9.:-]*\/[\w-]+$/i.test(value)
