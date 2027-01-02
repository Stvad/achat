// The code of an extension that's too long for a message goes as a file. What stands for it in a message, for achat and for the Worker.

/** In the message of a file: what extension is in it, as `{hash, name}`. Whoever sent it can claim anything, so what's in the file is compared with this. */
export const IN_FILE = 'dev.achat.extension.file'
export const CODE_TYPE = 'text/javascript'
/** As any other app has it, when somebody saves it there. */
export const fileNameFor = (name: string): string => `${name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'extension'}.js`

/** In bytes. Nothing that achat does with code takes long below this (docs/decisions/0018-everything-can-be-changed.md), and a server may take less. */
export const MOST_IN_FILE = 50_000_000

/** In bytes. More than this isn't fetched without asking, or uploaded again over a phone's own connection: it can be somebody's data for the day. */
export const LARGE = 5_000_000

export const sizeOf = (text: string): number => new TextEncoder().encode(text).length
export const megabytes = (bytes: number, round = Math.round): string => (round(bytes / 100_000) / 10).toLocaleString('en')
/** What's too large is rounded up, or it would look as large as what it may be. */
export const inMB = (bytes: number, round = Math.round): string => `${megabytes(bytes, round)} MB`
/** Throws if achat takes no code as long as this. So it's never turned on, and never sent. */
export const checkSize = (source: string | File): void => {
  const size = typeof source === 'string' ? sizeOf(source) : source.size
  if (size > MOST_IN_FILE) throw new Error(`This is too large: ${inMB(size, Math.ceil)}. The limit is ${inMB(MOST_IN_FILE)}.`)
}

/** For code that's more than somebody wanted to get without being asked. */
export class Larger extends Error {
  constructor(readonly size: number) { super(`Its code is ${inMB(size)}.`) }
}

export const isHash = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
/** Nothing that could lead to another address. */
export const isFileAddress = (value: unknown): value is string => typeof value === 'string' && /^mxc:\/\/[a-z0-9][a-z0-9.:-]*\/[\w-]+$/i.test(value)
