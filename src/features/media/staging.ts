import {stayOpen} from '@/app/stayOpen'
import type {ChatApi, MadePhotos, Mention, Message, OutgoingText, PlaceIn} from '@/chat/api'
import {withoutKeys} from '@/chat/withoutKeys'
import {hide, isHidden, keepFile, shownName, toFile} from '../keptFile'
import {DEFAULT_PHOTO_SIZE, readPhotoSize, type SentPhotoSize} from './photoSetting'
import {DEFAULT_SIZE, fits, isWorthIt, planFor, type Looked, type Plan, type VideoSize} from './smaller/plan'
import {readVideoSize} from './smaller/setting'
import {Stuck} from './smaller/safari'
import {smaller as inBrowser, type Smaller} from './smaller/smaller'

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
  /** A video that would be made smaller if Safari were closed and opened again (`Stuck`). */
  isStuck: boolean
  /** For a video that this device can make smaller. */
  video: StagedVideo | null
  /** For a photo that this device made smaller, in all sizes at once. */
  photo: MadePhotos | null
}

export interface StagedVideo {
  source: Looked
  /** What the server takes, in bytes, if that's known. */
  limit: number | null
  /** What it becomes (`planFor`). */
  plan: Plan | 'too long' | null
  /** From 0 to 1 while that's being made or waits for its turn. */
  done: number | null
  /** What goes out in place of the file, once there is one. */
  smaller: File | null
  /** This device couldn't do it, so the file goes as it is. */
  failed: boolean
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
  /** Which of them go out with this Send. */
  going: readonly number[]
  /** Set once these are out of the way, because a video was still being made smaller when Send was pressed: whether the dialog shows
   *  none, those that go out, or what was added since and waits for them. `away` also if it ended with an error. See `inDialog`. */
  behind: 'away' | 'going' | 'added' | null
  /** What the dialog says about places: whether these files keep theirs. Null until that's known, and then it says nothing. It never turns
   *  to yes by itself, and once it says no, no place goes out, whatever the chat is set to by then. */
  keepsPlaces: boolean | null
  /** For the videos in here. */
  size: VideoSize
  /** For the photos in here. */
  photoSize: SentPhotoSize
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
  /** Finds out what to say about places, each time the dialog opens. */
  askPlaces(roomId: string): void
  /** Somebody's choice, which holds for the chat (`Location.keep`). */
  setKeepsPlaces(roomId: string, keep: boolean): Promise<void>
  /** The answer about the files that are there now and whose place is `unclear`. */
  setEvenWithPlace(roomId: string, send: boolean): void
  /** Makes the videos anew, also after Send was pressed, as long as nothing goes out. */
  setSize(roomId: string, size: VideoSize): void
  /** The same for the photos. Those that were made already aren't made anew. */
  setPhotoSize(roomId: string, size: SentPhotoSize): void
  /** For what's `behind`. */
  putAway(roomId: string): void
  bringBack(roomId: string): void
  /** Ends a sending of which nothing has gone out yet, that is while it's `checking`. The files stay. */
  stop(roomId: string): void
  /** Takes out what the dialog shows. */
  clear(roomId: string): void
  /** Sends what's there now, in order, with the caption under the last. With `replyTo` the first is the
   *  answer, so it has the caption, and `answered` is called once it's in line, or `behind`: then it stays an answer, also
   *  if it's sent again or achat closes. What can't be sent stays, and so does what was added meanwhile. Sends nothing while there's a file
   *  to decide about (`setEvenWithPlace`). */
  send(roomId: string, replyTo?: Message, answered?: () => void): Promise<void>
}

const EMPTY: Stage = {items: [], caption: '', mentions: [], sending: false, checking: false, going: [], behind: null, keepsPlaces: null, size: DEFAULT_SIZE, photoSize: DEFAULT_PHOTO_SIZE, error: ''}
export const CAPTION = 'caption'
/** `video-tries` is for photos, too. */
const [FILES, MENTIONS, TRIES, ANSWER] = ['files', 'caption-mentions', 'video-tries', 'files-answer']
/** Reading a larger one into memory could end achat on a phone, and few servers would take it. */
const MOST_KEPT = 100_000_000
/** How often achat may close while it makes a video or photo smaller. After that, it may be what ends achat. */
const MOST_TRIES = 2

/** The whole chat has the files of threads too, and nobody sends them from there. */
const isOfThread = (place: string) => place.includes(' ')
/** What goes out for it. */
export const outgoing = ({file, video, photo}: Pick<Staged, 'file' | 'video' | 'photo'>, photoSize: SentPhotoSize): File =>
  video?.smaller ?? (photo && photoSize !== 'original' ? photo[photoSize] : file)
/** Which of them become smaller is for `smallerPhotos` to say. */
const mayBePhoto = ({type}: File) => /^image\/(?:jpe?g|png|hei[cf])$/.test(type)
export const inDialog = ({items, behind, going}: Stage): readonly Staged[] =>
  behind === null ? items : behind === 'away' ? [] : items.filter(({id}) => going.includes(id) === (behind === 'going'))
export const isBeingMade = ({video}: Staged): boolean => video !== null && video.done !== null

const toMentions = (kept: unknown): Mention[] =>
  (Array.isArray(kept) ? kept : []).filter((mention): mention is Mention => typeof mention?.userId === 'string' && typeof mention.text === 'string')

interface Answering {
  /** Of the files. */
  ids: readonly number[]
  to: Message | undefined
}
/** Without what isn't needed to send it, as the text box keeps it. */
const packAnswering = ({ids, to}: Answering) => ({ids, to: to ? withoutKeys(to) : null})
const toAnswering = (kept: unknown): Answering | null => {
  const {ids, to} = (kept ?? {}) as {ids?: unknown; to?: Partial<Message> | null}
  if (!Array.isArray(ids)) return null
  const isMessage = [to?.roomId, to?.eventId, to?.senderId].every(part => typeof part === 'string')
  return to && !isMessage ? null : {ids, to: to ? to as Message : undefined}
}

/** One for each sign-in, so nothing of one account is left for the next. */
const stagings = new WeakMap<ChatApi, Staging>()
export const stagingOf = (chat: ChatApi): Staging => {
  if (!stagings.has(chat)) stagings.set(chat, createStaging(chat))
  return stagings.get(chat)!
}

/** Files about to be sent, kept outside the page, one set for each room, so going elsewhere in the app
 *  loses nothing. They're on the device too, for when achat closes. */
export const createStaging = ({attachments, drafts}: Pick<ChatApi, 'attachments' | 'drafts'>, smaller: Smaller = inBrowser): Staging => {
  const listeners = new Set<() => void>()
  /** What to do when a file goes that couldn't be kept on the device. */
  const onlyHere = new Map<number, () => void>()
  /** Done when it's known whether the server takes what goes out for the file with this id. */
  const limits = new Map<number, Promise<void>>()
  const askLimit = async (roomId: string, id: number, file: File, signal?: AbortSignal) => {
    const refused = await attachments.refusal(isHidden(file) ? new File([file], shownName(file)) : file) // it names the file
    if (!refused || signal?.aborted) return
    looks.get(id)?.stop.abort()
    update(roomId, id, {refused})
  }
  /** Done when that's known, and whether it says where it was taken. */
  const looks = new Map<number, {done: Promise<void>; stop: AbortController}>()
  const look = (roomId: string, id: number, file: File | Promise<File>, stop = new AbortController()) => {
    const {signal} = stop
    const placeOf = (file: File) => attachments.location.look(file, signal).catch(() => {
      signal.throwIfAborted()
      return attachments.location.look(file, signal) // looks at the same file are one, and whoever ends it ends it for all
    })
    const place = file instanceof File ? placeOf(file) : file.then(placeOf)
    /** Another look has begun since, because something else is to go out. */
    const isOld = () => looks.has(id) && looks.get(id)!.stop !== stop
    const done = Promise.all([limits.get(id), place.then(place => { if (!isOld()) update(roomId, id, {place}) })])
      .then(() => {}, () => { if (!isOld()) looks.delete(id) }) // it's looked at again before it's sent
      .then(() => { if (!isOld()) update(roomId, id, {isChecked: true}) })
    looks.set(id, {done, stop})
    return done
  }

  /** Done when it's known what becomes of the video with this id. */
  const plans = new Map<number, Promise<void>>()
  const triesIn = (roomId: string) => ({...drafts.saved(TRIES).get(roomId) as Record<string, unknown>})
  const setTries = (roomId: string, id: number, count: number) => {
    const {[id]: before, ...others} = triesIn(roomId)
    if (count || before !== undefined) drafts.save(TRIES, roomId, count ? {...others, [id]: count} : Object.keys(others).length ? others : null)
  }
  /** Resolves with what goes out for it. Rejects when `signal` aborts. */
  const makeSmaller = async (roomId: string, {id, file, video: before}: Pick<Staged, 'id' | 'file' | 'video'>, signal: AbortSignal, onPlan: () => void): Promise<File> => {
    const [source, limit] = await Promise.all([before?.source ?? smaller.look(file, signal).catch((error: unknown) => {
      if (!(error instanceof Stuck)) throw error
      update(roomId, id, {isStuck: true})
      return null
    }), attachments.limit()])
    signal.throwIfAborted()
    if (!source) return file
    const plan = planFor(source, of(roomId).size, limit)
    const isToMake = plan !== null && plan !== 'too long'
    const tries = Number(triesIn(roomId)[id] ?? 0)
    const video: StagedVideo = {source, limit, plan, done: null, smaller: null, failed: isToMake && tries >= MOST_TRIES}
    const show = (by: Partial<StagedVideo>, more: Partial<Staged> = {}) => { if (!signal.aborted) update(roomId, id, {...more, video: {...video, ...by}}) }
    const begins = isToMake && !video.failed
    show({done: begins ? 0 : null}, source.saysPlace ? {place: 'known'} : {})
    onPlan()
    if (!begins) return file
    const letInterrupt = stayOpen()
    try {
      const made = await smaller.make(file, plan, source, signal, done => {
        if (done === 0) setTries(roomId, id, tries + 1)
        show({done})
      }).finally(() => setTries(roomId, id, 0))
      const isBetter = isWorthIt(made.size, file.size) || !fits(file.size, limit)
      if (isBetter && isHidden(file)) hide(made)
      show(isBetter ? {smaller: made} : {plan: null})
      return isBetter ? made : file
    } catch (error) {
      signal.throwIfAborted()
      console.warn('A video goes as it is', error)
      show({failed: true}, {isStuck: error instanceof Stuck})
      return file
    } finally {
      letInterrupt()
    }
  }
  /** The limit can become known only after the first plan. */
  const makeToFit = async (roomId: string, item: Pick<Staged, 'id' | 'file' | 'video'>, signal: AbortSignal, onPlan: () => void): Promise<File> => {
    const made = await makeSmaller(roomId, item, signal, onPlan)
    const video = of(roomId).items.find(({id}) => id === item.id)?.video
    if (!video || video.limit !== null || fits(made.size, await attachments.limit())) return made
    signal.throwIfAborted()
    return makeSmaller(roomId, {...item, video}, signal, onPlan)
  }
  /** Resolves with what goes out for it. Rejects when `signal` aborts. */
  const makePhoto = async (roomId: string, item: Pick<Staged, 'id' | 'file' | 'video' | 'photo'>, signal: AbortSignal): Promise<File> => {
    const {id, file} = item
    if (item.photo) return outgoing(item, of(roomId).photoSize)
    const tries = () => Number(triesIn(roomId)[id] ?? 0)
    if (tries() >= MOST_TRIES) return file
    const making = attachments.smallerPhotos(file, signal, isAtWork => setTries(roomId, id, isAtWork ? tries() + 1 : 0)).then(photo => {
      signal.throwIfAborted()
      if (photo && isHidden(file)) Object.values(photo).forEach(hide)
      update(roomId, id, {photo})
      return outgoing({...item, photo}, of(roomId).photoSize)
    })
    if (of(roomId).photoSize !== 'original') return making
    making.catch(() => {}) // only for the list of sizes
    return file
  }
  /** Finds out all there is to know before it's sent. */
  const prepare = (roomId: string, item: Pick<Staged, 'id' | 'file' | 'video' | 'photo'>) => {
    const {id, file} = item
    const isPhoto = mayBePhoto(file)
    if (!isPhoto && !smaller.takes(file)) {
      limits.set(id, askLimit(roomId, id, file))
      return void look(roomId, id, file)
    }
    looks.get(id)?.stop.abort()
    const stop = new AbortController()
    const {signal} = stop
    let out!: Promise<File>
    if (isPhoto) out = makePhoto(roomId, item, signal)
    else plans.set(id, new Promise(resolve => { out = makeToFit(roomId, item, signal, resolve).finally(resolve) }))
    limits.set(id, out.then(file => askLimit(roomId, id, file, signal), () => {}))
    void look(roomId, id, out, stop)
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
      plans.delete(id)
      setTries(roomId, id, 0)
      void drafts.files.drop(FILES, roomId, id)
      onlyHere.get(id)?.()
      onlyHere.delete(id)
    })
    change(roomId, {error: '', items: items.filter(({id}) => !ids.includes(id))})
    dropAnswering(roomId)
  }
  const stage = (roomId: string, files: readonly Pick<Staged, 'id' | 'file'>[], place: 'first' | 'last') => {
    const added = files.map(({id, file}) => ({id, file, url: /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : null, place: 'none' as const, isChecked: false, refused: null, evenWithPlace: false, unkept: null, isStuck: false, video: null, photo: null}))
    const {items, behind, sending} = of(roomId)
    show(roomId, {items: place === 'first' ? [...added, ...items] : [...items, ...added], behind: behind && sending ? 'added' : null, ...!items.length && {size: readVideoSize(), photoSize: readPhotoSize()}})
    if (!isOfThread(roomId)) added.forEach(one => prepare(roomId, one))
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

  /** No if that can't be found out: the place stays out then, and the dialog says so. */
  const isKept = (roomId: string) => attachments.location.isKept(roomId).catch(() => false)
  /** The newest question for `keepsPlaces` of each room, while it's open. Only its answer counts, or a late one could change what's said
   *  about other files. */
  const asking = new Map<string, Promise<void>>()
  const ask = (roomId: string): Promise<void> => {
    const asked = isKept(roomId).then(keepsPlaces => {
      if (asking.get(roomId) !== asked) return
      asking.delete(roomId)
      show(roomId, {keepsPlaces})
    })
    asking.set(roomId, asked)
    return asked
  }
  /** Waits until that's known. Another device can have said no since the dialog said yes. */
  const settlePlaces = async (roomId: string) => {
    if (of(roomId).keepsPlaces === null) await (asking.get(roomId) ?? ask(roomId))
    if (of(roomId).keepsPlaces) await ask(roomId)
  }

  /** Those that someone has to decide about first. `left` are the ones that nobody has taken out by then. */
  const undecided = async (roomId: string, left: () => readonly Staged[]): Promise<readonly Staged[]> => {
    await settlePlaces(roomId)
    if (of(roomId).keepsPlaces) return []
    await Promise.all(left().map(async item => {
      await looks.get(item.id)?.done
      // If that look failed, or was ended for another one at the same file.
      if (looks.has(item.id) || !left().some(({id}) => id === item.id)) return
      update(roomId, item.id, {isChecked: false})
      await look(roomId, item.id, outgoing(item, of(roomId).photoSize))
    }))
    return left().filter(({place, evenWithPlace}) => place === 'unclear' && !evenWithPlace)
  }

  const listed = (items: readonly Staged[]) => items.map(({file}) => shownName(file)).join(', ')
  /** The newest sending of each room. An older one can have been cancelled. */
  const sendings = new Map<string, symbol>()
  /** What these files are an answer to, or that they're none, from when they went `behind`: from then on the text box may be
   *  about something else, or achat closed. */
  const answering = new Map([...drafts.saved(ANSWER)].flatMap(([roomId, kept]) => {
    const known = toAnswering(kept)
    return known ? [[roomId, known]] : []
  }))
  const setAnswering = (roomId: string, now: Answering | null) => {
    if (now) answering.set(roomId, now)
    else answering.delete(roomId)
    drafts.save(ANSWER, roomId, now && packAnswering(now))
  }
  /** Once none of its files is left. */
  const dropAnswering = (roomId: string) => {
    if (!of(roomId).items.some(({id}) => answering.get(roomId)?.ids.includes(id)) && answering.has(roomId)) setAnswering(roomId, null)
  }

  const loaded = drafts.files.all(FILES).catch(error => {
    console.warn('Files that weren’t sent couldn’t be brought back', error)
    return []
  }).then(kept => {
    new Set(kept.map(({place}) => place)).forEach(roomId => stage(roomId, kept.flatMap(({place, id, pieces: [piece]}) => {
      const file = place === roomId && toFile(piece)
      return file ? [{id, file}] : []
    }), 'first'))
    // Those of files that couldn't be kept.
    drafts.saved(TRIES).forEach((_, roomId) => Object.keys(triesIn(roomId)).map(Number).filter(id => of(roomId).items.every(item => item.id !== id)).forEach(id => setTries(roomId, id, 0)))
    drafts.saved(ANSWER).forEach((_, roomId) => (answering.has(roomId) ? dropAnswering(roomId) : setAnswering(roomId, null)))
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
    askPlaces: roomId => {
      if (of(roomId).sending) return
      show(roomId, {keepsPlaces: null})
      void ask(roomId)
    },
    setKeepsPlaces: (roomId, keep) => {
      asking.delete(roomId)
      show(roomId, {keepsPlaces: keep})
      return attachments.location.keep(roomId, keep)
    },
    setEvenWithPlace: (roomId, send) => show(roomId, {error: '', items: of(roomId).items.map(item => (item.place === 'unclear' ? {...item, evenWithPlace: send} : item))}),
    setSize: (roomId, size) => {
      const {sending, checking, items, size: before} = of(roomId)
      const videos = items.filter(({video}) => video)
      if (size === before || (sending && !checking)) return
      videos.forEach(({id}) => setTries(roomId, id, 0))
      show(roomId, {size, error: '', items: items.map(item => (item.video ? {...item, isChecked: false, evenWithPlace: false, isStuck: false, refused: null, place: 'none', video: {...item.video, done: null, smaller: null, failed: false}} : item))})
      videos.forEach(item => prepare(roomId, item))
    },
    setPhotoSize: (roomId, photoSize) => {
      const {sending, checking, items, photoSize: before} = of(roomId)
      const photos = items.filter(({file}) => mayBePhoto(file))
      if (photoSize === before || (sending && !checking)) return
      show(roomId, {photoSize, error: '', items: items.map(item => (photos.includes(item) ? {...item, isChecked: false, refused: null} : item))})
      photos.forEach(item => prepare(roomId, item))
    },
    putAway: roomId => show(roomId, {behind: 'away'}),
    bringBack: roomId => show(roomId, {behind: of(roomId).sending ? 'going' : null}),
    stop: roomId => {
      if (!of(roomId).checking) return
      sendings.delete(roomId)
      show(roomId, {sending: false, checking: false, going: [], behind: null})
    },
    clear: roomId => remove(roomId, inDialog(of(roomId)).map(({id}) => id)),
    send: async (roomId, answers, answered) => {
      const {items: chosen, caption, mentions, sending} = of(roomId)
      if (sending) return
      const before = answering.get(roomId)
      const isKnown = !!before && chosen.some(({id}) => before.ids.includes(id))
      const replyTo = isKnown ? before.to : answers
      const letGo = isKnown ? undefined : answered
      const ids = chosen.map(({id}) => id)
      /** Those that the caption and the answer were for. Others can have been added before achat closed. */
      const own = isKnown ? before.ids : ids
      const mine = Symbol('sending')
      sendings.set(roomId, mine)
      const isYes = chosen.every(({place, evenWithPlace}) => place !== 'unclear' || evenWithPlace) // one box for all of them
      change(roomId, {items: isYes ? chosen : chosen.map(item => ({...item, evenWithPlace: false})), sending: true, checking: true, going: ids, behind: null, error: ''})
      /** Those that nobody has taken out since. */
      const left = () => of(roomId).items.filter(({id}) => ids.includes(id))
      try {
        await Promise.all(chosen.map(({id}) => plans.get(id)))
        if (left().some(isBeingMade)) {
          setAnswering(roomId, {ids: own, to: replyTo})
          show(roomId, {behind: 'away'})
          letGo?.()
        }
        for (let known: readonly unknown[] = []; ;) {
          const now = () => left().map(({id}) => limits.get(id))
          known = now()
          await Promise.all(known)
          if (sendings.get(roomId) !== mine) return
          const refused = left().filter(item => item.refused)
          if (refused.length) throw new Error(`Nothing was sent. First take out ${listed(refused)}.`)
          const asked = await undecided(roomId, left)
          if (sendings.get(roomId) !== mine) return
          if (now().some(one => !known.includes(one))) continue // somebody chose another size
          if (asked.length) throw new Error(`Nothing was sent. First decide about ${listed(asked)} below.`)
          break
        }
        const items = left()
        const withoutPlace = !of(roomId).keepsPlaces
        change(roomId, {checking: false})
        const captioned = replyTo ? 0 : items.findLastIndex(({id}) => own.includes(id))
        for (const [i, item] of items.entries()) {
          const {id, evenWithPlace} = item
          const file = outgoing(item, of(roomId).photoSize)
          await attachments.send(roomId, {file, evenWithPlace, withoutPlace, spoiler: isHidden(file), ...(i === captioned && {caption: caption.trim(), mentions}), replyTo: i === 0 ? replyTo : undefined})
          if (i === 0) {
            if (answering.has(roomId)) setAnswering(roomId, {ids: own, to: undefined})
            letGo?.()
          }
          if (i === captioned) {
            const more = of(roomId).caption.slice(caption.length).trim() // added meanwhile
            change(roomId, {caption: more, mentions: more ? of(roomId).mentions : []})
          }
          remove(roomId, [id])
        }
      } catch (error) {
        change(roomId, {error: (error as Error).message})
      }
      change(roomId, {sending: false, checking: false, going: [], ...of(roomId).behind !== 'away' && {behind: null}})
      if (of(roomId).keepsPlaces) void settlePlaces(roomId) // a no from another device can be why a file is left
    },
  }
}
