/** A file as `chat.drafts` keeps it: its bytes, because browsers don't keep a file itself in a private window. */
type KeptFile = Pick<File, 'name' | 'type' | 'lastModified'> & {bytes: ArrayBuffer}

export const toKept = async (file: File): Promise<KeptFile> => {
  const {name, type, lastModified} = file
  return {name, type, lastModified, bytes: await file.arrayBuffer()}
}

/** Null if it isn't one. */
export const toFile = (kept: unknown): File | null => {
  const {bytes, name, type, lastModified} = (kept ?? {}) as Partial<KeptFile>
  return bytes instanceof ArrayBuffer && typeof name === 'string' ? new File([bytes], name, {type, lastModified}) : null
}
