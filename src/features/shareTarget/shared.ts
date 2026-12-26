/** What another app handed over, until the person picks a conversation for it. */
export interface Shared {
  text: string
  files: readonly File[]
}

// public/sw.js puts it there, under the names in public/manifest.webmanifest.
const CACHE = 'achat-shared-v1'
const KEY = '/share'

const isEmpty = ({name, size}: File) => !name && !size
const isNameOf = ({name}: File, text: string) => name === text || name.startsWith(`${text}.`)

/** Apps differ in what they put where: a link can be in any of the three, and a title may be repeated
 *  in the text, or be the name of the file. Null if there's nothing to send. */
export const readShared = (form: FormData): Shared | null => {
  const files = form.getAll('files').filter(value => value instanceof File).filter(file => !isEmpty(file))
  const parts = ['title', 'text', 'url'].map(name => form.get(name)).filter(value => typeof value === 'string').map(part => part.trim())
    .filter((part, i, all) => part && all.indexOf(part) === i)
  const saidElsewhere = (part: string) => parts.some(other => other !== part && other.includes(part)) || files.some(file => isNameOf(file, part))
  const text = parts.filter(part => !saidElsewhere(part)).join('\n')
  return text || files.length ? {text, files} : null
}

const load = async (): Promise<Shared | null> => {
  const kept = await caches.match(KEY, {cacheName: CACHE})
  return kept ? readShared(await kept.formData()) : null
}

let state: Shared | null | undefined
let loading: Promise<void> | undefined
const listeners = new Set<() => void>()
const setState = (next: Shared | null) => {
  state = next
  listeners.forEach(listener => listener())
}

/** Undefined until it's known. */
export const shared = (): Shared | null | undefined => state

export const subscribeToShared = (listener: () => void): (() => void) => {
  listeners.add(listener)
  // Once is enough: whatever is shared later comes with a new page.
  loading ??= load().catch(error => {
    console.warn('What was shared couldn’t be read', error)
    return null
  }).then(found => { if (state === undefined) setState(found) })
  return () => listeners.delete(listener)
}

export const forgetShared = async (): Promise<void> => {
  setState(null)
  await caches.delete(CACHE)
}
