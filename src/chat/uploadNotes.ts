// The last larger or failed uploads, to be able to tell afterwards whether it was achat, the connection or the server. Only on
// this device, and without names, rooms or addresses. Signing out deletes them.
import type {UploadEnd, UploadNews} from '@/engine/uploads'

/** `sent` is how many bytes went out. */
export type UploadTry = Omit<UploadEnd, 'state'> & {sent: number}
export interface UploadNote {
  at: number
  agent: string
  size: number
  /** From pressing Send until it was ready for the engine: looked through for a place, measured, with its cover picture.
   *  Null if that's not known, such as after a restart. */
  readyMs: number | null
  /** From then until the first byte went out: stored on the device, encrypted, and whatever was sent before it. */
  storedMs: number | null
  tries: number
  last: UploadTry[]
  end: 'sent' | 'cancelled' | null
}

const KEY = 'achat.uploads'
const [MOST_NOTES, MOST_TRIES] = [10, 5]
/** Smaller ones that arrived say nothing, and there are many: the preview of each photo is one. */
const WORTH_NOTING = 1_000_000

export const readUploadNotes = (): UploadNote[] => {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    return Array.isArray(kept) ? kept as UploadNote[] : []
  } catch {
    return []
  }
}
export const forgetUploadNotes = async (): Promise<void> => localStorage.removeItem(KEY)

const keep = (notes: readonly UploadNote[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(notes.slice(-MOST_NOTES)))
  } catch {
    // No room left. What the person writes matters more.
  }
}

/** Notes a try that has ended. */
export const noteUpload = (news: Exclude<UploadNews, {state: 'going'}>, prepared: Pick<UploadNote, 'readyMs' | 'storedMs'>) => {
  const {size, state, sent, sendMs, answerMs, status} = news
  const notes = readUploadNotes()
  const isSame = notes.at(-1)?.size === size && notes.at(-1)?.end === null
  if (state === 'sent' && size < WORTH_NOTING && !isSame) return
  const known = isSame ? notes.pop()! : {at: Date.now(), agent: navigator.userAgent, size, ...prepared, tries: 0, last: []}
  const note: UploadNote = {
    ...known, tries: known.tries + 1, last: [...known.last, {sent, sendMs, answerMs, status}].slice(-MOST_TRIES),
    end: state === 'failed' ? null : state,
  }
  keep([...notes, note])
}

/** Someone gave a file up between two tries. */
export const noteGivenUp = (size: number) => {
  const notes = readUploadNotes()
  const last = notes.at(-1)
  if (last?.size === size && last.end === null) keep([...notes.slice(0, -1), {...last, end: 'cancelled'}])
}
