// What the Worker's own requests have in common.
export interface Answer {
  status: number
  body?: object
  /** Of the code in `body`, if it's an extension. */
  hash?: string
}
export type Body = Record<string, unknown>

export const refuse = (status: number, error: string): Answer => ({status, body: {error}})
export const DONE: Answer = {status: 204}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
export const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)
