import type {Drafts} from '@/chat/api'

/** A file as `chat.drafts` keeps it: its bytes, because browsers don't keep a file itself in a private window. */
type KeptFile = Pick<File, 'name' | 'type' | 'lastModified'> & {bytes: ArrayBuffer}

/** Answers as `files.keep` does. */
export const keepFile = async (files: Drafts['files'], part: string, place: string, id: number, file: File): Promise<boolean> => {
  try {
    const {name, type, lastModified} = file
    return await files.keep(part, place, id, {name, type, lastModified, bytes: await file.arrayBuffer()} satisfies KeptFile)
  } catch (error) {
    console.warn('A file couldn’t be read to keep it', error)
    return false
  }
}

/** Null if it isn't one. */
export const toFile = (kept: unknown): File | null => {
  const {bytes, name, type, lastModified} = (kept ?? {}) as Partial<KeptFile>
  return bytes instanceof ArrayBuffer && typeof name === 'string' ? new File([bytes], name, {type, lastModified}) : null
}
