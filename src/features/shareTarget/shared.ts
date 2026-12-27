/** What another app handed over, until the person picks a conversation for it. */
export interface Shared {
  /** Its name on this device. */
  key: string
  text: string
  files: readonly File[]
  /** It's there, but the browser can't read it any more. */
  isUnreadable?: boolean
}

// public/sw.js puts each there, with the names of its parts from public/manifest.webmanifest.
const CACHE = 'achat-shared-v1'

const isEmpty = ({name, size}: File) => !name && !size
const isNameOf = ({name}: File, title: string) => name === title || name.startsWith(`${title}.`)
/** Word for word, so that a short title isn't found inside an address. */
const contains = (text: string, part: string) => ` ${text.replace(/\s+/g, ' ')} `.includes(` ${part.replace(/\s+/g, ' ')} `)

/** Apps differ in what they put where: a link can be in any of the three, and a title may be repeated
 *  in the text, or be the name of the file. Null if there's nothing to send. */
export const readShared = (form: FormData): Omit<Shared, 'key'> | null => {
  const files = form.getAll('files').filter(value => value instanceof File).filter(file => !isEmpty(file))
  const [title, ...others] = ['title', 'text', 'url'].map(name => form.get(name))
    .map(value => (typeof value === 'string' ? value.replaceAll('\r\n', '\n').trim() : '')) // forms make every line end in \r\n
  const parts = [files.some(file => isNameOf(file, title)) ? '' : title, ...others].filter(Boolean)
  const isRepeated = (part: string, i: number) => parts.some((other, j) => j !== i && contains(other, part) && (j < i || !contains(part, other)))
  const text = parts.filter((part, i) => !isRepeated(part, i)).join('\n')
  return text || files.length ? {text, files} : null
}

/** The newest first. */
const load = async (): Promise<readonly Shared[]> => {
  const cache = await caches.open(CACHE)
  const all = await Promise.all((await cache.keys()).map(async (key): Promise<Shared | null> => {
    try {
      const kept = await cache.match(key)
      if (!kept) return null // another tab is done with it
      const found = readShared(await kept.formData())
      if (found) return {...found, key: key.url}
      await cache.delete(key)
      return null
    } catch (error) {
      console.warn('Something that was shared couldn’t be read', error)
      return {key: key.url, text: '', files: [], isUnreadable: true}
    }
  }))
  return all.filter(one => one !== null).reverse()
}

let state: readonly Shared[] | undefined
let loading: Promise<void> | undefined
const listeners = new Set<() => void>()
const setState = (next: readonly Shared[]) => {
  state = next
  listeners.forEach(listener => listener())
}

/** What waits, the newest first. Undefined until it's known. */
export const shared = (): readonly Shared[] | undefined => state

export const subscribeToShared = (listener: () => void): (() => void) => {
  listeners.add(listener)
  // Once is enough: whatever is shared later comes with a new page.
  loading ??= load().catch(error => {
    console.warn('What was shared couldn’t be read', error)
    return []
  }).then(found => { if (state === undefined) setState(found) })
  return () => listeners.delete(listener)
}

/** Doesn't offer it any more, but leaves it on the device: after achat closed, it's offered again. */
export const setAside = (one: Shared): void => setState((state ?? []).filter(({key}) => key !== one.key))

export const forgetOne = async (one: Shared): Promise<void> => {
  setAside(one)
  await (await caches.open(CACHE)).delete(one.key)
}

const COUNT_MS = 2000
/** Whether anything waits on the device. Yes if the browser can't tell. */
export const hasShared = async (): Promise<boolean> => {
  const count = async () => (await (await caches.open(CACHE)).keys()).length
  return Promise.race([count().then(shares => shares > 0), new Promise<true>(resolve => setTimeout(() => resolve(true), COUNT_MS))]).catch(() => true)
}

/** For signing out. */
export const forgetShared = async (): Promise<void> => {
  setState([])
  await caches.delete(CACHE)
}
