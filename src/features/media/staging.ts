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
  /** `caption` goes under what's written there already. */
  add(roomId: string, files: readonly File[], caption?: string): void
  remove(roomId: string, id: number): void
  setCaption(roomId: string, caption: string): void
  clear(roomId: string): void
  /** Sends what's there now, in order, with the caption under the last. The first answers `replyTo`,
   *  in a thread all of them, because that keeps them there, and `answered` is called once it's in line. What can't be sent stays, and so does what was added
   *  meanwhile. */
  send(roomId: string, replyTo?: Message, answered?: () => void): Promise<void>
}

const EMPTY: Stage = {items: [], caption: '', sending: false, error: ''}

/** One for each sign-in, so nothing of one account is left for the next. */
const stagings = new WeakMap<ChatApi, Staging>()
export const stagingOf = (chat: ChatApi): Staging => {
  if (!stagings.has(chat)) stagings.set(chat, createStaging(chat))
  return stagings.get(chat)!
}

/** Files about to be sent, kept outside the page, one set for each room, so going elsewhere in the app
 *  loses nothing. */
export const createStaging = (chat: Pick<ChatApi, 'attachments'>): Staging => {
  const listeners = new Set<() => void>()
  const stages = new Map<string, Stage>()
  let count = 0
  const of = (roomId: string) => stages.get(roomId) ?? EMPTY
  const change = (roomId: string, by: Partial<Stage>) => {
    const stage = {...of(roomId), ...by}
    // With the last file go the words that were meant for it.
    stages.set(roomId, stage.items.length ? stage : EMPTY)
    listeners.forEach(listener => listener())
  }
  const remove = (roomId: string, ids: readonly number[]) => {
    const {items} = of(roomId)
    items.forEach(({id, url}) => ids.includes(id) && url && URL.revokeObjectURL(url))
    change(roomId, {items: items.filter(({id}) => !ids.includes(id))})
  }
  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    of,
    add: (roomId, files, caption = '') => {
      const added = files.map(file => ({id: ++count, file, url: /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : null, hasPlace: false}))
      change(roomId, {items: [...of(roomId).items, ...added], caption: [of(roomId).caption, caption].filter(Boolean).join('\n')})
      added.forEach(async ({id, file}) => {
        if (!await chat.attachments.location.has(file).catch(() => false)) return
        change(roomId, {items: of(roomId).items.map(item => (item.id === id ? {...item, hasPlace: true} : item))})
      })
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
          await chat.attachments.send(roomId, {file, caption: last ? caption.trim() : undefined, replyTo: i === 0 || replyTo?.inThread ? replyTo : undefined})
          if (i === 0) answered?.()
          if (last) change(roomId, {caption: of(roomId).caption.slice(caption.length).trim()}) // more may have been added
          remove(roomId, [id])
        }
      } catch (error) {
        change(roomId, {error: (error as Error).message})
      }
      change(roomId, {sending: false})
    },
  }
}
