import {stayOpen} from '@/app/stayOpen'
import type {ChatApi, Mention, Message, OutgoingText, PlaceIn} from '@/chat/api'
import {isHidden, keepFile, shownName, toFile} from '../keptFile'

export interface Staged {
  id: number
  file: File
  /** For a picture or video, to show it. */
  url: string | null
  /** Whether it says where it was taken. `none` until it was looked through. */
  place: PlaceIn
  isChecked: boolean
  /** Why the server won't take it, in words to show. */
  refused: string | null
  /** Someone decided to send it although its place is `unclear`. */
  evenWithPlace: boolean
  unkept: Unkept | null
}

/** Why a file isn't on the device, so that it's gone if achat closes: it's too large, or there's no space. */
export type Unkept = 'size' | 'device'

export interface Stage {
  items: readonly Staged[]
  caption: string
  /** Whom the caption mentions. */
  mentions: readonly Mention[]
  sending: boolean
  /** Sending waits until the files were looked through. Until then, they can still be taken out. */
  checking: boolean
  error: string
}

type Caption = Pick<OutgoingText, 'body' | 'mentions'>

export interface Staging {
  subscribe(listener: () => void): () => void
  /** Resolves once those from before achat closed are there. */
  loaded: Promise<void>
  /** A caption without files is one whose files were taken out or couldn't be kept. It belongs in the text box. */
  of(roomId: string): Stage
  /** `caption` goes under what's written there already. Resolves once nothing would be lost if achat closed:
   *  each file is on the device, sent or taken out. */
  add(roomId: string, files: readonly File[], caption?: Caption): Promise<void>
  /** Not while they go out, which is when `sending` but not `checking`. */
  remove(roomId: string, id: number): void
  setCaption(roomId: string, caption: string): void
  /** Remembers whom these words in the caption stand for. */
  mention(roomId: string, mention: Mention): void
  /** The answer about the files that are there now and whose place is `unclear`. */
  setEvenWithPlace(roomId: string, send: boolean): void
  clear(roomId: string): void
  /** Sends what's there now, in order, with the caption under the last. With `replyTo` the first is the
   *  answer, so it has the caption, and `answered` is called once it's in line. What can't be sent stays,
   *  and so does what was added meanwhile. Sends nothing while there's a file to decide about
   *  (`setEvenWithPlace`). */
  send(roomId: string, replyTo?: Message, answered?: () => void): Promise<void>
}

const EMPTY: Stage = {items: [], caption: '', mentions: [], sending: false, checking: false, error: ''}
export const CAPTION = 'caption'
const [FILES, MENTIONS] = ['files', 'caption-mentions']
/** Reading a larger one into memory could end achat on a phone, and few servers would take it. */
const MOST_KEPT = 100_000_000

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
  /** What to do when a file goes that couldn't be kept on the device. */
  const onlyHere = new Map<number, () => void>()
  /** Done when it's known whether the server takes the file with this id. */
  const limits = new Map<number, Promise<void>>()
  const askLimit = async (roomId: string, {id, file}: Pick<Staged, 'id' | 'file'>) => {
    const refused = await attachments.refusal(isHidden(file) ? new File([file], shownName(file)) : file) // it names the file
    if (!refused) return
    looks.get(id)?.stop.abort()
    update(roomId, id, {refused})
  }
  /** Done when that's known, and whether it says where it was taken. */
  const looks = new Map<number, {done: Promise<void>; stop: AbortController}>()
  const look = (roomId: string, {id, file}: Pick<Staged, 'id' | 'file'>) => {
    const stop = new AbortController()
    const done = Promise.all([limits.get(id), attachments.location.look(file, stop.signal).then(place => update(roomId, id, {place}))])
      .then(() => {}, () => { looks.delete(id) }) // it's looked at again before it's sent
      .then(() => update(roomId, id, {isChecked: true}))
    looks.set(id, {done, stop})
    return done
  }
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
    const mentions = caption || items.length ? stage.mentions : [] // undo can bring an emptied caption back
    stages.set(roomId, {...items.length ? stage : EMPTY, items, caption, mentions})
    listeners.forEach(listener => listener())
  }
  const update = (roomId: string, id: number, by: Partial<Staged>) =>
    show(roomId, {items: of(roomId).items.map(item => (item.id === id ? {...item, ...by} : item))})
  const change = (roomId: string, by: Partial<Stage>) => {
    show(roomId, by)
    const {caption, mentions} = withKept(roomId)
    drafts.save(CAPTION, roomId, caption || null)
    drafts.save(MENTIONS, roomId, mentions.length ? mentions : null)
  }
  const remove = (roomId: string, ids: readonly number[]) => {
    const {items} = of(roomId)
    items.forEach(({id, url}) => ids.includes(id) && url && URL.revokeObjectURL(url))
    ids.forEach(id => {
      looks.get(id)?.stop.abort()
      looks.delete(id)
      limits.delete(id)
      void drafts.files.drop(FILES, roomId, id)
      onlyHere.get(id)?.()
      onlyHere.delete(id)
    })
    change(roomId, {error: '', items: items.filter(({id}) => !ids.includes(id))})
  }
  const stage = (roomId: string, files: readonly Pick<Staged, 'id' | 'file'>[], place: 'first' | 'last') => {
    const added = files.map(({id, file}) => ({id, file, url: /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : null, place: 'none' as const, isChecked: false, refused: null, evenWithPlace: false, unkept: null}))
    const {items} = of(roomId)
    show(roomId, {items: place === 'first' ? [...added, ...items] : [...items, ...added]})
    added.forEach(one => {
      limits.set(one.id, askLimit(roomId, one))
      void look(roomId, one)
    })
  }

  /** Resolves once it wouldn't be lost if achat closed. */
  const keep = async (roomId: string, {id, file}: Pick<Staged, 'id' | 'file'>): Promise<void> => {
    const isTooLarge = file.size > MOST_KEPT
    if (isTooLarge) drafts.files.hold(FILES, roomId, id)
    const isKept = isTooLarge ? Promise.resolve(false) : keepFile(drafts.files, FILES, roomId, id, file)
    const isWanted = () => of(roomId).items.some(item => item.id === id)
    const letClose = stayOpen({unsent: true, handOver: async () => (await isKept || !isWanted() ? null : {name: shownName(file), file})})
    const unkept: Unkept | null = isTooLarge ? 'size' : await isKept ? null : 'device'
    if (unkept && isWanted()) {
      update(roomId, id, {unkept})
      await new Promise<void>(resolve => onlyHere.set(id, resolve))
    }
    letClose()
  }

  /** Those that someone has to decide about first. `left` are the ones that nobody has taken out by then. */
  const undecided = async (roomId: string, left: () => readonly Staged[]): Promise<readonly Staged[]> => {
    if (await attachments.location.isKept(roomId)) return []
    await Promise.all(left().map(item => {
      const known = looks.get(item.id)
      if (known) return known.done
      update(roomId, item.id, {isChecked: false})
      return look(roomId, item)
    }))
    if (await attachments.location.isKept(roomId)) return [] // since then
    return left().filter(({place, evenWithPlace}) => place === 'unclear' && !evenWithPlace)
  }

  const listed = (items: readonly Staged[]) => items.map(({file}) => shownName(file)).join(', ')
  /** The newest sending of each room. An older one can have been cancelled. */
  const sendings = new Map<string, symbol>()

  const loaded = drafts.files.all(FILES).catch(error => {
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
    loaded,
    of,
    add: async (roomId, files, caption) => {
      const added = files.map(file => ({id: drafts.files.newId(), file}))
      stage(roomId, added, 'last')
      if (caption?.body) {
        const {caption: before, mentions} = of(roomId)
        change(roomId, {caption: [before, caption.body].filter(Boolean).join('\n'), mentions: [...caption.mentions ?? [], ...mentions]})
      }
      await Promise.all(added.map(one => keep(roomId, one)))
    },
    remove: (roomId, id) => remove(roomId, [id]),
    setCaption: (roomId, caption) => change(roomId, {caption}),
    mention: (roomId, mention) => change(roomId, {mentions: [mention, ...of(roomId).mentions.filter(({text}) => text !== mention.text)]}),
    setEvenWithPlace: (roomId, send) => show(roomId, {error: '', items: of(roomId).items.map(item => (item.place === 'unclear' ? {...item, evenWithPlace: send} : item))}),
    clear: roomId => remove(roomId, of(roomId).items.map(({id}) => id)),
    send: async (roomId, replyTo, answered) => {
      const {items: chosen, caption, mentions, sending} = of(roomId)
      if (sending) return
      const mine = Symbol('sending')
      sendings.set(roomId, mine)
      change(roomId, {sending: true, checking: true, error: ''})
      /** Those that nobody has taken out since. */
      const left = () => of(roomId).items.filter(({id}) => chosen.some(item => item.id === id))
      try {
        await Promise.all(chosen.map(({id}) => limits.get(id)))
        const refused = left().filter(item => item.refused)
        if (refused.length) throw new Error(`Nothing was sent. First take out ${listed(refused)}.`)
        const asked = await undecided(roomId, left)
        if (sendings.get(roomId) !== mine) return
        if (asked.length) throw new Error(`Nothing was sent. First decide about ${listed(asked)} below.`)
        const items = left()
        change(roomId, {checking: false})
        const captioned = replyTo ? 0 : items.length - 1
        for (const [i, {id, file, evenWithPlace}] of items.entries()) {
          await attachments.send(roomId, {file, evenWithPlace, spoiler: isHidden(file), ...(i === captioned && {caption: caption.trim(), mentions}), replyTo: i === 0 ? replyTo : undefined})
          if (i === 0) answered?.()
          if (i === captioned) {
            const more = of(roomId).caption.slice(caption.length).trim() // added meanwhile
            change(roomId, {caption: more, mentions: more ? of(roomId).mentions : []})
          }
          remove(roomId, [id])
        }
      } catch (error) {
        change(roomId, {error: (error as Error).message})
      }
      change(roomId, {sending: false, checking: false})
    },
  }
}
