import type {Drafts} from '@/chat/api'
import {documentName, hiddenName} from '@/chat/words'

/** A file as `chat.drafts` keeps it: its bytes, because browsers don't keep a file itself in a private window. */
type KeptFile = Pick<File, 'name' | 'type' | 'lastModified'> & {bytes: ArrayBuffer; hidden: boolean}

const hidden = new WeakSet<File>()
/** Somebody hid what's in it, and that goes along with the file wherever it's sent. */
export const hide = (file: File): File => {
  hidden.add(file)
  return file
}
export const isHidden = (file: File): boolean => hidden.has(file)
/** What to call it on the screen. */
export const shownName = (file: File): string => (isHidden(file) ? hiddenName(file.type.startsWith('video/')) : documentName(file.name))

/** Answers as `files.keep` does. */
export const keepFile = async (files: Drafts['files'], part: string, place: string, id: number, file: File): Promise<boolean> => {
  try {
    const {name, type, lastModified} = file
    return await files.keep(part, place, id, {name, type, lastModified, bytes: await file.arrayBuffer(), hidden: isHidden(file)} satisfies KeptFile)
  } catch (error) {
    console.warn('A file couldn’t be read to keep it', error)
    return false
  }
}

/** Null if it isn't one. */
export const toFile = (kept: unknown): File | null => {
  const {bytes, name, type, lastModified, hidden: wasHidden} = (kept ?? {}) as Partial<KeptFile>
  if (!(bytes instanceof ArrayBuffer) || typeof name !== 'string') return null
  const file = new File([bytes], name, {type, lastModified})
  return wasHidden ? hide(file) : file
}
