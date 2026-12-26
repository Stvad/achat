import {stayOpen} from '@/app/stayOpen'
import type {ChatApi, Message} from '@/chat/api'
import {toFile, toKept} from '../keptFile'

export interface Staged {
  id: number
  file: File
  /** For a picture or video, to show it. */
  url: string | null
  /** It says where it was taken. Found out a moment after it's added. */
  hasPlace: boolean
  unkept: Unkept | null
}

/** Why a file isn't on the device, so that it's gone if achat closes: it's too large, or there's no space. */
export type Unkept = 'size' | 'device'

export interface Stage {
  items: readonly Staged[]
  caption: string
  sending: boolean
  error: string
}

export interface Staging {
  subscribe(listener: () => void): () => void
  /** A caption without files is one whose files couldn't be kept. */
  of(roomId: string): Stage
  /** `caption` goes under what's written there already. Resolves once nothing would be lost if achat closed:
   *  each file is on the device, sent or taken out. */
  add(roomId: string, files: readonly File[], caption?: string): Promise<void>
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
/** Reading a larger one into memory could end achat on a phone, and few servers would take it. */
const MOST_KEPT = 100_000_000

/** One for each sign-in, so nothing of one account is left for the next. */
const stagings = new WeakMap<ChatApi, Staging>()
export const stagingOf = (chat: ChatApi): Staging => {
  if (!stagings.has(chat)) stagings.set(chat, createStaging(chat))
  return stagings.get(chat)!
}

/** Files about to be sent, kept outside the page, one set for each room, so going elsewhere in the app
 *  loses nothing. They're on the device too, for when achat closes. */
export const createStaging = ({attachments, drafts}: Pick<ChatApi, 'attachments' | 'drafts'>): Staging => {
  const listeners = new Set<() => void>()
  /** What to do when a file goes that couldn't be kept on the device. */
  const onlyHere = new Map<number, () => void>()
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
    ids.forEach(id => {
      void drafts.files.drop(FILES, roomId, id)
      onlyHere.get(id)?.()
      onlyHere.delete(id)
    })
    change(roomId, {items: items.filter(({id}) => !ids.includes(id))})
  }
  const stage = (roomId: string, files: readonly Pick<Staged, 'id' | 'file'>[], place: 'first' | 'last') => {
    const added = files.map(({id, file}) => ({id, file, url: /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : null, hasPlace: false, unkept: null}))
    const {items} = of(roomId)
    change(roomId, {items: place === 'first' ? [...added, ...items] : [...items, ...added]})
    added.forEach(async ({id, file}) => {
      if (!await attachments.location.has(file).catch(() => false)) return
      change(roomId, {items: of(roomId).items.map(item => (item.id === id ? {...item, hasPlace: true} : item))})
    })
  }

  const isStaged = (roomId: string, id: number) => of(roomId).items.some(item => item.id === id)
  /** Why it isn't on the device, or null if it is, or needn't be any more. */
  const keep = async (roomId: string, {id, file}: Pick<Staged, 'id' | 'file'>): Promise<Unkept | null> => {
    if (file.size > MOST_KEPT) return 'size'
    const kept = await toKept(file)
    return !isStaged(roomId, id) || await drafts.files.keep(FILES, roomId, id, kept) ? null : 'device'
  }
  const keepOrSay = async (roomId: string, one: Pick<Staged, 'id' | 'file'>): Promise<void> => {
    const unkept = await keep(roomId, one).catch((error): Unkept => {
      console.warn('A file couldn’t be kept', error)
      return 'device'
    })
    if (!unkept || !isStaged(roomId, one.id)) return
    change(roomId, {items: of(roomId).items.map(item => (item.id === one.id ? {...item, unkept} : item))})
    const letClose = stayOpen()
    await new Promise<void>(resolve => onlyHere.set(one.id, resolve))
    letClose()
  }

  /** Added by this page. A slow look at what's on the device can find them there too. */
  const own = new Set<number>()
  // Read now, because adding a file saves a new one.
  const captions = drafts.saved(CAPTION)
  drafts.files.all(FILES).catch(error => {
    console.warn('Files that weren’t sent couldn’t be brought back', error)
    return []
  }).then(kept => {
    new Set(kept.map(({place}) => place)).forEach(roomId => stage(roomId, kept.flatMap(({place, id, pieces: [piece]}) => {
      const file = place === roomId && !own.has(id) && toFile(piece)
      return file ? [{id, file}] : []
    }), 'first'))
    captions.forEach((caption, roomId) => {
      if (typeof caption !== 'string') return
      if (of(roomId).items.length) change(roomId, {caption: [of(roomId).caption, caption].filter(Boolean).join('\n')})
      else stages.set(roomId, {...EMPTY, caption})
    })
    listeners.forEach(listener => listener())
  })

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    of,
    add: async (roomId, files, caption = '') => {
      const added = files.map(file => ({id: drafts.files.newId(), file}))
      added.forEach(({id}) => own.add(id))
      stage(roomId, added, 'last')
      if (caption) change(roomId, {caption: [of(roomId).caption, caption].filter(Boolean).join('\n')})
      await Promise.all(added.map(one => keepOrSay(roomId, one)))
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
