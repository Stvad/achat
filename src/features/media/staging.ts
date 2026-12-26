import type {ChatApi, Mention, Message, OutgoingText} from '@/chat/api'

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
  /** Whom the caption mentions. */
  mentions: readonly Mention[]
  sending: boolean
  error: string
}

type Caption = Pick<OutgoingText, 'body' | 'mentions'>

export interface Staging {
  subscribe(listener: () => void): () => void
  /** A caption without files is one whose files were taken out or couldn't be kept. It belongs in the text box. */
  of(roomId: string): Stage
  /** `caption` goes under what's written there already. Resolves once each file is on this device, or was
   *  sent or taken out. One that can't be kept is nowhere else until then. */
  add(roomId: string, files: readonly File[], caption?: Caption): Promise<void>
  remove(roomId: string, id: number): void
  setCaption(roomId: string, caption: string): void
  clear(roomId: string): void
  /** Sends what's there now, in order, with the caption under the last. With `replyTo` the first is the
   *  answer, so it has the caption, and `answered` is called once it's in line. What can't be sent stays,
   *  and so does what was added meanwhile. */
  send(roomId: string, replyTo?: Message, answered?: () => void): Promise<void>
}

const EMPTY: Stage = {items: [], caption: '', mentions: [], sending: false, error: ''}
const [FILES, CAPTION, MENTIONS] = ['files', 'caption', 'caption-mentions']
/** Reading a larger one into memory could end achat on a phone, and few servers would take it. */
const MOST_KEPT = 100_000_000

/** Its bytes, because browsers don't keep a file itself in a private window. */
type KeptAs = Pick<File, 'name' | 'type' | 'lastModified'> & {bytes: ArrayBuffer}
const toFile = (kept: unknown): File | null => {
  const {bytes, name, type, lastModified} = (kept ?? {}) as Partial<KeptAs>
  return bytes instanceof ArrayBuffer && typeof name === 'string' ? new File([bytes], name, {type, lastModified}) : null
}

const toMentions = (kept: unknown): Mention[] =>
  (Array.isArray(kept) ? kept : []).filter((mention): mention is Mention => typeof mention?.userId === 'string' && typeof mention.text === 'string')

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
  const stages = new Map<string, Stage>()
  const of = (roomId: string) => stages.get(roomId) ?? EMPTY
  /** Captions from before achat closed, until the files that were with them are here. */
  const captions = new Map([...drafts.saved(CAPTION)].flatMap(([roomId, caption]) => (typeof caption === 'string' ? [[roomId, caption]] : [])))
  const captionMentions = drafts.saved(MENTIONS)
  const withKept = (roomId: string): Pick<Stage, 'caption' | 'mentions'> => {
    const {caption, mentions} = of(roomId)
    const kept = captions.get(roomId)
    // The newer first, because of two people for the same words the first counts.
    return kept ? {caption: [caption, kept].filter(Boolean).join('\n'), mentions: [...mentions, ...toMentions(captionMentions.get(roomId))]} : {caption, mentions}
  }
  /** Only on the screen. The whole chat has the files of threads too, and their words aren't its own to save. */
  const show = (roomId: string, by: Partial<Stage>) => {
    const {items, caption, ...stage} = {...of(roomId), ...by}
    const mentions = caption ? stage.mentions : []
    stages.set(roomId, {...items.length ? stage : EMPTY, items, caption, mentions})
    listeners.forEach(listener => listener())
  }
  const change = (roomId: string, by: Partial<Stage>) => {
    show(roomId, by)
    const {caption, mentions} = withKept(roomId)
    drafts.save(CAPTION, roomId, caption || null)
    drafts.save(MENTIONS, roomId, mentions.length ? mentions : null)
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
    show(roomId, {items: place === 'first' ? [...added, ...items] : [...items, ...added]})
    added.forEach(async ({id, file}) => {
      if (!await attachments.location.has(file).catch(() => false)) return
      show(roomId, {items: of(roomId).items.map(item => (item.id === id ? {...item, hasPlace: true} : item))})
    })
  }

  const isThere = (roomId: string, id: number) => of(roomId).items.some(item => item.id === id)
  const keep = async (roomId: string, {id, file}: Pick<Staged, 'id' | 'file'>): Promise<boolean> => {
    if (file.size > MOST_KEPT) return false
    const {name, type, lastModified} = file
    const bytes = await file.arrayBuffer()
    return isThere(roomId, id) && drafts.files.keep(FILES, roomId, id, {name, type, lastModified, bytes} satisfies KeptAs)
  }
  const left = (roomId: string, id: number) => new Promise<void>(resolve => {
    const look = () => {
      if (isThere(roomId, id)) return
      listeners.delete(look)
      resolve()
    }
    listeners.add(look)
    look()
  })

  drafts.files.all(FILES).catch(error => {
    console.warn('Files that weren’t sent couldn’t be brought back', error)
    return []
  }).then(kept => {
    new Set(kept.map(({place}) => place)).forEach(roomId => stage(roomId, kept.flatMap(({place, id, pieces: [piece]}) => {
      const file = place === roomId && toFile(piece)
      return file ? [{id, file}] : []
    }), 'first'))
    captions.forEach((_, roomId) => stages.set(roomId, {...of(roomId), ...withKept(roomId)}))
    captions.clear()
    listeners.forEach(listener => listener())
  })

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    of,
    add: async (roomId, files, caption) => {
      const added = files.map(file => ({id: drafts.files.newId(), file}))
      stage(roomId, added, 'last')
      if (caption?.body) {
        const {caption: before, mentions} = of(roomId)
        change(roomId, {caption: [before, caption.body].filter(Boolean).join('\n'), mentions: [...caption.mentions ?? [], ...mentions]})
      }
      await Promise.all(added.map(async one => {
        const isKept = await keep(roomId, one).catch(error => console.warn('A file couldn’t be kept', error))
        if (!isKept) await left(roomId, one.id)
      }))
    },
    remove: (roomId, id) => remove(roomId, [id]),
    setCaption: (roomId, caption) => change(roomId, {caption}),
    clear: roomId => remove(roomId, of(roomId).items.map(({id}) => id)),
    send: async (roomId, replyTo, answered) => {
      const {items, caption, mentions, sending} = of(roomId)
      if (sending) return
      change(roomId, {sending: true, error: ''})
      try {
        const captioned = replyTo ? 0 : items.length - 1
        for (const [i, {id, file}] of items.entries()) {
          await attachments.send(roomId, {file, ...(i === captioned && {caption: caption.trim(), mentions}), replyTo: i === 0 ? replyTo : undefined})
          if (i === 0) answered?.()
          if (i === captioned) change(roomId, {caption: of(roomId).caption.slice(caption.length).trim()}) // more may have been added
          remove(roomId, [id])
        }
      } catch (error) {
        change(roomId, {error: (error as Error).message})
      }
      change(roomId, {sending: false})
    },
  }
}
