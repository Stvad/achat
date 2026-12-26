import {decode, isBlurhashValid} from 'blurhash'
import type {Engine} from '@/engine/engine'
import type {SendStateView, TimelineItemContentView} from '@/engine/generated/protocol'
import type {Message} from './api'
import type {ChatCore} from './core'
import {measure, showable, UNMEASURED} from './measure'
import {safeMimeType} from './mimeType'

/** What comes with a file, checked: the sender wrote it, so any of it may be missing or untrue. */
export interface Attachment {
  filename: string
  caption: string | null
  mime: string | null
  width: number | null
  height: number | null
  durationMs: number | null
  /** Recorded in the chat, as opposed to a sound file. */
  voice: boolean
  /** Loudness over time, 0 to 1. Empty when the sender gave none. */
  waveform: readonly number[]
  blurhash: string | null
  animated: boolean
  /** Set while your own file is on its way. */
  upload: {sent: number; total: number} | null
}

export interface OutgoingAttachment {
  file: File
  caption?: string
  /** Makes it a voice message. The waveform goes from 0 to 1. */
  voice?: {durationMs: number; waveform: readonly number[]}
}

export interface Attachments {
  /** Resolves once it's in line to be sent. From then on the message itself says how it's going. */
  send(roomId: string, attachment: OutgoingAttachment): Promise<void>
  /** Drops a message of yours that hasn't been sent. */
  cancel(message: Message): Promise<void>
  /** A picture of a photo or video that's quick to load. Null if a video came without one. */
  preview(message: Message): Promise<Blob | null>
  /** A few coloured smudges to show until the picture is there. */
  blur(message: Message): ImageData | null
}

/** Larger claims are nonsense, and would make nonsense of the layout. */
const MAX_SIDE = 100_000
const MAX_WAVEFORM = 1024
const PREVIEW_PX = 800
const BLUR_PX = 32

const positive = (value: unknown, max = Number.MAX_SAFE_INTEGER): number | null =>
  typeof value === 'number' && value > 0 && value <= max ? value : null

const KINDS = ['image', 'video', 'audio', 'file', 'sticker'] as const

export const toAttachment = (content: TimelineItemContentView, state: SendStateView | null): Attachment | null => {
  if (!(KINDS as readonly string[]).includes(content.kind)) return null
  const given = content as Partial<Record<string, unknown>>
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
  const [width, height] = [positive(given.width, MAX_SIDE), positive(given.height, MAX_SIDE)]
  const blurhash = text(given.blurhash)
  const progress = state?.status === 'sending' ? state.progress : null
  return {
    filename: text(given.filename) ?? text(given.body) ?? 'file',
    caption: text(given.caption),
    mime: text(given.mime),
    width: width && height && width, height: width && height && height,
    durationMs: positive(given.duration_ms),
    voice: given.voice === true,
    waveform: Array.isArray(given.waveform)
      ? given.waveform.slice(0, MAX_WAVEFORM).map(level => (positive(level) === null ? 0 : Math.min(1, level))) : [],
    blurhash: blurhash && isBlurhashValid(blurhash).result ? blurhash : null,
    animated: given.animated === true || given.mime === 'image/gif',
    upload: progress && progress.total > 0 ? {sent: progress.current, total: progress.total} : null,
  }
}

export const fetchFile = async (engine: Engine, message: Message): Promise<Blob> => {
  const {source, mime} = message.content as {source?: unknown; mime?: string | null}
  if (typeof source !== 'string') throw new Error('This message has no file.')
  return new Blob([await engine.media(source)], {type: safeMimeType(mime)})
}

export const createAttachments = (core: ChatCore): Attachments => {
  const {engine} = core
  let limit: Promise<number | null> | undefined
  // Not kept after a failure. The server refuses files that are too large anyway.
  const uploadLimit = () => (limit ??= engine.rpc.messages.mediaConfig().then(({upload_size}) => upload_size, () => {
    limit = undefined
    return null
  }))
  return {
    send: async (roomId, {file: chosen, caption, voice}) => {
      const file = await showable(chosen)
      const max = await uploadLimit()
      if (max !== null && file.size > max) {
        throw new Error(`${file.name} is too large. This server takes up to ${Math.floor(max / 1_000_000)} MB.`)
      }
      const {thumbnail, ...measured} = voice ? {...UNMEASURED, duration_ms: Math.round(voice.durationMs)} : await measure(file)
      await engine.sendAttachment({
        room_id: roomId, filename: file.name, mime: file.type || 'application/octet-stream', caption: caption || null,
        info: {...measured, voice: !!voice, waveform: voice ? [...voice.waveform] : null, animated: null, audio_metadata: null, gif: false},
      }, file, thumbnail)
    },
    cancel: async message => {
      const transaction = core.item(message)?.transaction_id
      const stopped = transaction && await engine.rpc.messages.cancelSend({room_id: message.roomId, transaction_id: transaction})
      if (!stopped) throw new Error('It’s already sent.')
    },
    preview: async message => {
      const {source, thumbnail} = message.content as {source?: unknown; thumbnail?: unknown}
      // A thumbnail of a moving picture stands still.
      if (typeof thumbnail === 'string' && !message.attachment?.animated) return new Blob([await engine.media(thumbnail)], {type: 'image/jpeg'})
      if (message.kind === 'm.video') return null
      if (typeof source !== 'string' || message.attachment?.animated) return fetchFile(engine, message)
      // Made by the server, which it can do only for files that aren't encrypted. Otherwise it's the whole file.
      const type = safeMimeType(message.attachment?.mime)
      return new Blob([await engine.media(source, PREVIEW_PX)], {type})
    },
    blur: ({attachment}) => {
      if (!attachment?.blurhash) return null
      return new ImageData(new Uint8ClampedArray(decode(attachment.blurhash, BLUR_PX, BLUR_PX)), BLUR_PX, BLUR_PX)
    },
  }
}
