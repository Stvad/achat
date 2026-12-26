import type {ChatApi, Message} from '@/chat/api'

export interface Staged {
  id: number
  file: File
  /** For a picture or video, to show it. */
  url: string | null
  /** It says where it was taken. Found out a moment after it's added. */
  hasPlace: boolean
}

export interface Stage {
  items: readonly Staged[]
  caption: string
  sending: boolean
  error: string
}

export interface Staging {
  subscribe(listener: () => void): () => void
  of(roomId: string): Stage
  add(roomId: string, files: readonly File[]): void
  remove(roomId: string, id: number): void
  setCaption(roomId: string, caption: string): void
  clear(roomId: string): void
  /** Sends what's there now, in order, with the caption under the last. The first answers `replyTo`,
   *  and `answered` is called once it's in line. What can't be sent stays, and so does what was added
   *  meanwhile. */
  send(roomId: string, replyTo?: Message, answered?: () => void): Promise<void>
}

const EMPTY: Stage = {items: [], caption: '', sending: false, error: ''}
const [FILES, CAPTION] = ['files', 'caption']

/** Files about to be sent, kept outside the page, one set for each room, so going elsewhere in the app
 *  loses nothing. They're on the device too, for when achat closes. */
export const createStaging = ({attachments, drafts}: Pick<ChatApi, 'attachments' | 'drafts'>): Staging => {
  const listeners = new Set<() => void>()
  const stages = new Map<string, Stage>()
  const of = (roomId: string) => stages.get(roomId) ?? EMPTY
  const change = (roomId: string, by: Partial<Stage>) => {
    const stage = {...of(roomId), ...by}
    // With the last file go the words that were meant for it.
    stages.set(roomId, stage.items.length ? stage : EMPTY)
    drafts.save(CAPTION, roomId, of(roomId).caption || null)
    listeners.forEach(listener => listener())
  }
  const remove = (roomId: string, ids: readonly number[]) => {
    const {items} = of(roomId)
    items.forEach(({id, url}) => ids.includes(id) && url && URL.revokeObjectURL(url))
    ids.forEach(id => void drafts.files.drop(FILES, roomId, id))
    change(roomId, {items: items.filter(({id}) => !ids.includes(id))})
  }
  const stage = (roomId: string, files: readonly Pick<Staged, 'id' | 'file'>[], place: 'first' | 'last') => {
    const added = files.map(({id, file}) => ({id, file, url: /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : null, hasPlace: false}))
    const {items} = of(roomId)
    change(roomId, {items: place === 'first' ? [...added, ...items] : [...items, ...added]})
    added.forEach(async ({id, file}) => {
      if (!await attachments.location.has(file).catch(() => false)) return
      change(roomId, {items: of(roomId).items.map(item => (item.id === id ? {...item, hasPlace: true} : item))})
    })
  }

  // Read now, because adding a file saves a new one.
  const captions = drafts.saved(CAPTION)
  drafts.files.all(FILES).then(kept => {
    new Set([...kept.map(({place}) => place), ...captions.keys()]).forEach(roomId => {
      const isHere = (id: number) => of(roomId).items.some(item => item.id === id)
      stage(roomId, kept.flatMap(({place, id, pieces: [file]}) => (place === roomId && file instanceof File && !isHere(id) ? [{id, file}] : [])), 'first')
      const caption = captions.get(roomId)
      if (typeof caption === 'string') change(roomId, {caption: [caption, of(roomId).caption].filter(Boolean).join('\n')})
    })
  }).catch(error => console.warn('Files that weren’t sent couldn’t be brought back', error))

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    of,
    add: (roomId, files) => {
      const added = files.map(file => ({id: drafts.files.newId(), file}))
      added.forEach(({id, file}) => void drafts.files.keep(FILES, roomId, id, file))
      stage(roomId, added, 'last')
    },
    remove: (roomId, id) => remove(roomId, [id]),
    setCaption: (roomId, caption) => change(roomId, {caption}),
    clear: roomId => remove(roomId, of(roomId).items.map(({id}) => id)),
    send: async (roomId, replyTo, answered) => {
      const {items, caption, sending} = of(roomId)
      if (sending) return
      change(roomId, {sending: true, error: ''})
      try {
        for (const [i, {id, file}] of items.entries()) {
          const last = i === items.length - 1
          await attachments.send(roomId, {file, caption: last ? caption.trim() : undefined, replyTo: i === 0 ? replyTo : undefined})
          if (i === 0) answered?.()
          if (last) change(roomId, {caption: ''})
          remove(roomId, [id])
        }
      } catch (error) {
        change(roomId, {error: (error as Error).message})
      }
      change(roomId, {sending: false})
    },
  }
}
