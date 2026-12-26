import type {ChatApi, OwnExtension} from './api'
import type {ChatCore} from './core'
import {hashOf} from './hash'
import {createSealedList} from './sealedList'

const LIST = 'dev.achat.extensions'
/** One for each, because an event may have 64 KB. Encrypting makes it a third longer. */
const codeOf = (id: string) => `dev.achat.extension.${id}`
const MOST_BYTES = 45_000

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const parseItem = (value: unknown): OwnExtension | null => {
  const {id, name, hash, on, rooms} = (value ?? {}) as Partial<Record<keyof OwnExtension, unknown>>
  if (!isText(id) || typeof name !== 'string' || !isText(hash) || typeof on !== 'boolean') return null
  // Which rooms it was for decides what it may reach, so one that says something else doesn't run everywhere instead.
  if (rooms !== null && !(Array.isArray(rooms) && rooms.every(isText))) return null
  return {id, name, hash, on, rooms}
}

/**
 * In the account's data, encrypted like reminders. The server can neither read nor make them, so what is in the list
 * was agreed to by this person, on one of their devices. The list has the hash of each one's code, so the code that
 * belongs to an older or newer list doesn't pass for it.
 */
export const createOwnExtensions = (core: ChatCore): ChatApi['ownExtensions'] => {
  const {account} = core.engine.rpc
  const saved = createSealedList<OwnExtension>(core, {
    type: LIST, field: 'extensions', parseItem, inOrder: (a, b) => (a.id < b.id ? -1 : 1),
    locked: 'Enter your recovery key first, in Settings under “Recovery”. Your extensions are saved encrypted with it, so that all your devices have them and the server can’t read or change them.',
  })
  return {
    list: saved.list,
    version: saved.version,
    load: async ({id, hash}) => {
      const {state, content} = await account.sealedData({event_type: codeOf(id)})
      const source = state === 'sealed' && (content as {source?: unknown} | null)?.source
      if (!isText(source) || await hashOf(source) !== hash) throw new Error('Its code hasn’t arrived on this device yet.')
      return source
    },
    put: async ({name, source, rooms}, id = crypto.randomUUID()) => {
      const length = new TextEncoder().encode(JSON.stringify({source})).length
      if (length > MOST_BYTES) throw new Error(`This is too long to save: ${Math.ceil(length / 1000)} KB, and ${MOST_BYTES / 1000} KB is the most.`)
      const hash = await hashOf(source)
      await saved.prepare() // which says so if nothing can be saved
      // The code first: a device that sees the list before it would find the old code, and wait.
      await account.setSealedData({event_type: codeOf(id), content: {source}})
      await saved.change(now => [...now.filter(each => each.id !== id), {id, name, hash, on: true, rooms}])
    },
    change: (id, change) => saved.change(now => now.map(each => (each.id === id ? {...each, ...change} : each))),
    remove: async id => {
      await saved.change(now => now.filter(each => each.id !== id))
      // Matrix can't delete it. What's left of it can't run, so failing here holds nothing up.
      await account.setData({event_type: codeOf(id), content: {}}).catch(error => console.warn('The code of an extension is still kept', error))
    },
    saveAgain: async (extensions, after) => {
      for (const {id, source} of extensions) await account.setSealedData({event_type: codeOf(id), content: {source}})
      await saved.replace(extensions.map(({id, name, hash, on, rooms}) => ({id, name, hash, on, rooms})), after)
    },
    dropUnreadable: saved.dropUnreadable,
  }
}
