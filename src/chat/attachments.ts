import {createLoadedPictures} from './reminderPictures'
import {decode, isBlurhashValid} from 'blurhash'
import {EngineError, type Engine} from '@/engine/engine'
import {WORTH_IT} from '@/engine/deliveries'
import {NOT_YET} from '@/engine/notYet'
import type {TimelineItemContentView} from '@/engine/generated/protocol'
import type {FileOf, Mention, Message} from './api'
import {serverOf} from './address'
import type {ChatCore} from './core'
import {createLocation, type Location} from './location'
import {toOutgoing} from '../../shared/markdown'
import {measure, THUMBNAIL_PX, UNMEASURED} from './measure'
import {safeMimeType} from './mimeType'
import {takeOutLocation} from './placeInFile'
import {inTime} from './people'
import {answerTo} from './replies'
import {isHeic, showable, smallerPhotos, type SmallerPhotos} from './smallerPhotos'

/** What comes with a file, checked: the sender wrote it, so any of it may be missing or untrue. */
export interface Attachment {
  filename: string
  mime: string | null
  /** In bytes. */
  size: number | null
  width: number | null
  height: number | null
  durationMs: number | null
  /** Recorded in the chat, as opposed to a sound file. */
  voice: boolean
  /** Loudness over time, 0 to 1. Empty when the sender gave none. */
  waveform: readonly number[]
  blurhash: string | null
  /** Set when its sender hid it, so that it shows only after a tap: why, or empty if they didn't say. */
  spoiler: string | null
  animated: boolean
}

export interface OutgoingAttachment {
  file: File
  caption?: string
  /** Sends it although it may say where it was taken in a way that can't be taken out. Only after asking. */
  evenWithPlace?: boolean
  /** Whoever sends it was told that its place stays out. So it does, also if the room keeps places by now. */
  withoutPlace?: boolean
  /** Others see it only after a tap, if their app knows of that. */
  spoiler?: boolean
  /** As for a text, for the caption. */
  mentions?: readonly Mention[]
  /** Makes it a voice message. The waveform goes from 0 to 1. */
  voice?: {durationMs: number; waveform: readonly number[]}
  replyTo?: Message
  /** As for a text. */
  threadId?: string | null
}

export interface Attachments {
  /** Where a photo or video was taken, which `send` leaves out unless the room keeps it. */
  location: Location
  /** Why the server wouldn't take the file, in words to show. Null if it would, or if nobody knows. Never rejects. */
  refusal(file: File): Promise<string | null>
  /** The most bytes that the server takes in a file. Null if nobody knows. Never rejects. */
  limit(): Promise<number | null>
  /** src/chat/smallerPhotos.ts */
  smallerPhotos: SmallerPhotos
  /** Resolves once it's in line to be sent. From then on the message itself says how it's going. Refuses
   *  a file whose place is `unclear`, unless it goes with its place or `evenWithPlace` is set. */
  send(roomId: string, attachment: OutgoingAttachment): Promise<void>
  /** A picture of a photo or video that's quick to load. Null if a video came without one. */
  preview(message: FileOf): Promise<Blob | null>
  /** The same for a tiny one beside words. Null also if only the whole of a large file would do. */
  tiny(file: FileOf): Promise<Blob | null>
  /** A few coloured smudges to show until the picture is there. */
  blur(message: Pick<FileOf, 'attachment'>): ImageData | null
}

/** Larger claims are nonsense, and would make nonsense of the layout. */
const MAX_SIDE = 100_000
const MAX_WAVEFORM = 1024
/** Synapse has none larger than 800 × 600 unless it's told to, and that's 450 × 600 for a tall one: too little to be sharp. A file up to
 *  this size comes whole instead. */
const LIGHT_FILE = 500_000
/** Three times the size shown, for sharp screens (`src/features/media/media.css`). */
const TINY_PX = 128
/** The engine has them already, unless the chat was never open. */
const MEMBERS_MS = 3000
const BLUR_PX = 32

const positive = (value: unknown, max = Number.MAX_SAFE_INTEGER): number | null =>
  typeof value === 'number' && value > 0 && value <= max ? value : null

const KINDS = ['image', 'video', 'audio', 'file', 'sticker'] as const

export const toAttachment = (content: TimelineItemContentView): Attachment | null => {
  if (!(KINDS as readonly string[]).includes(content.kind)) return null
  const given = content as Partial<Record<string, unknown>>
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
  const [width, height] = [positive(given.width, MAX_SIDE), positive(given.height, MAX_SIDE)]
  const blurhash = text(given.blurhash)
  return {
    filename: text(given.filename) ?? text(given.body) ?? 'file',
    mime: text(given.mime),
    size: positive(given.size),
    width: width && height && width, height: width && height && height,
    durationMs: positive(given.duration_ms),
    voice: given.voice === true,
    waveform: Array.isArray(given.waveform)
      ? given.waveform.slice(0, MAX_WAVEFORM).map(level => (positive(level) === null ? 0 : Math.min(1, level))) : [],
    blurhash: blurhash && isBlurhashValid(blurhash).result ? blurhash : null,
    spoiler: typeof given.spoiler === 'string' ? given.spoiler.trim() : null,
    animated: given.animated === true || given.mime === 'image/gif',
  }
}

/** The whole file, or a picture made to fit `within`, if the server can make one. */
export const fetchFile = async (engine: Engine, {content: {source}, attachment}: FileOf, within = 0): Promise<Blob> => {
  if (typeof source !== 'string') throw new Error('This message has no file.')
  return new Blob([await engine.media(source, within)], {type: safeMimeType(attachment?.mime)})
}

/** The server itself waits some 20 seconds each time before it says that a file isn't there yet. */
const [ASK_AGAIN_MS, LOOKS] = [1000, 30]
/** The whole file, also if it's still on its way because its message went out first (src/engine/deliveries.ts). `onNotYet` is told if so. */
export const waitForFile = async (engine: Engine, message: FileOf, onNotYet?: () => void, within = 0): Promise<Blob> => {
  for (let looks = 1; ; looks++) {
    try {
      return await fetchFile(engine, message, within)
    } catch (error) {
      if (!(error instanceof EngineError) || error.code !== NOT_YET) throw error
      if (looks >= LOOKS) throw new Error('It’s still on its way. Whoever sent it may have to open their app again.', {cause: error})
      onNotYet?.()
      await new Promise(resolve => setTimeout(resolve, ASK_AGAIN_MS))
    }
  }
}

/** The engine gives an address, or for what's encrypted `{"file": …}`, as in the message. */
export const isEncryptedSource = (source: string): boolean => source.startsWith('{')
const isLight = ({attachment}: Pick<FileOf, 'attachment'>): boolean => (attachment?.size ?? Infinity) <= LIGHT_FILE

/** What to fetch for a tiny picture. Null if only the whole of a large file would do. */
export const sourceOfTiny = (file: FileOf): string | null => {
  const {kind, content: {source, thumbnail}} = file
  if (typeof thumbnail === 'string') return thumbnail
  if (kind === 'm.video' || typeof source !== 'string') return null
  // Nobody says how large a sticker is, and none is.
  return kind === 'm.sticker' || isLight(file) || !isEncryptedSource(source) ? source : null
}

export const createAttachments = (core: ChatCore, handingOver: (roomId: string, file: File, cover: number | null, readyMs: number) => () => void = () => () => {}, loaded = createLoadedPictures()): Attachments => {
  const {engine} = core
  /** Also for reminders, which have to make do with what's here. */
  const noting = (load: (file: FileOf) => Promise<Blob | null>) => async (file: FileOf) => {
    const picture = await load(file)
    loaded.note(file, picture)
    return picture
  }
  let limit: Promise<number | null> | undefined
  // Asked again while it isn't known. The server refuses files that are too large anyway.
  const uploadLimit = () => (limit ??= engine.rpc.messages.mediaConfig().then(({upload_size}) => upload_size, () => null).then(max => {
    if (max === null) limit = undefined
    return max
  }))
  const tooLarge = ({name, size}: File, max: number | null) =>
    max !== null && size > max ? `${name} is too large. This server takes up to ${Math.floor(max / 1_000_000)} MB.` : null
  const location = createLocation(core)
  /** Whether a file's message may go out before it. Another server gets it from this one as soon as somebody there wants it, a bridge at once for whoever
   *  is behind it. If it isn't there yet, that fails for them without a word. So only if everybody is on this server, as far as is known soon. */
  const mayFollow = async (roomId: string, {size}: File): Promise<boolean> => {
    // The engine's worker can't tell a file that isn't encrypted from one that is if nobody knows its kind.
    if (size < WORTH_IT || !core.rooms().some(room => room.room_id === roomId && room.encrypted)) return false
    const members = await inTime(engine.rpc.members.list({room_id: roomId, memberships: ['join', 'invite']}), [], MEMBERS_MS)
    return members.length > 0 && members.every(({user_id: id}) => serverOf(id) === serverOf(core.userId))
  }
  return {
    location,
    refusal: async file => (isHeic(file) ? null : tooLarge(file, await uploadLimit())), // that one gets smaller on the way
    limit: uploadLimit,
    smallerPhotos,
    send: async (roomId, {file: chosen, caption, mentions, evenWithPlace, withoutPlace, spoiler, voice, replyTo, threadId}) => {
      const began = performance.now()
      const redrawn = await showable(chosen)
      // Once for both checks: on a bad connection each time can take long, and by now it can't be cancelled.
      const max = await uploadLimit()
      const refuseTooLarge = (one: File) => {
        const why = tooLarge(one, max)
        if (why) throw new Error(why)
      }
      refuseTooLarge(redrawn) // before looking through it, which can take long. A PNG just over the limit could still shrink
      const keepsPlace = !withoutPlace && await location.isKept(roomId) // asked last: drawing takes a while
      const {file, unclear} = keepsPlace ? {file: redrawn, unclear: false} : await takeOutLocation(redrawn)
      if (unclear && !evenWithPlace) throw new Error(`${chosen.name} may say where it was taken, and achat can’t take that out.`)
      refuseTooLarge(file) // a PNG can have grown
      const {thumbnail, ...measured} = voice ? {...UNMEASURED, duration_ms: Math.round(voice.durationMs)} : await measure(file)
      const words = toOutgoing({body: caption ?? '', mentions})
      const itMayFollow = await mayFollow(roomId, file)
      const takeBack = handingOver(roomId, file, thumbnail && thumbnail.file.size, performance.now() - began)
      await engine.sendAttachment({
        room_id: roomId, filename: file.name, mime: file.type || 'application/octet-stream', caption: words.body || null, formatted_caption: words.formatted, ...answerTo({replyTo, threadId}, words.mentions), mentions_room: words.mentions_room, spoiler: !!spoiler,
        info: {...measured, voice: !!voice, waveform: voice ? [...voice.waveform] : null, animated: null, audio_metadata: null, gif: false},
      }, file, thumbnail, itMayFollow).catch((error: unknown) => {
        takeBack()
        throw error
      })
    },
    preview: noting(async message => {
      const {thumbnail} = message.content
      const animated = message.attachment?.animated
      // A thumbnail of a moving picture stands still.
      if (typeof thumbnail === 'string' && !animated) return new Blob([await engine.media(thumbnail)], {type: 'image/jpeg'})
      if (message.kind === 'm.video') return null
      // The server can make a smaller one only of files that aren't encrypted. Otherwise it's the whole file.
      return waitForFile(engine, message, undefined, animated || isLight(message) ? 0 : THUMBNAIL_PX)
    }),
    tiny: noting(async file => {
      const source = sourceOfTiny(file)
      if (source === null) return null
      // Asked for as `preview` does it, so that the engine has it already where the message itself was shown.
      if (source === file.content.thumbnail) return new Blob([await engine.media(source)], {type: 'image/jpeg'})
      return waitForFile(engine, file, undefined, isEncryptedSource(source) || isLight(file) ? 0 : TINY_PX)
    }),
    blur: ({attachment}) => {
      if (!attachment?.blurhash) return null
      return new ImageData(new Uint8ClampedArray(decode(attachment.blurhash, BLUR_PX, BLUR_PX)), BLUR_PX, BLUR_PX)
    },
  }
}
