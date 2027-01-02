import {IN_FILE} from '../../shared/codeFile'
import {extensionsIn} from '../../shared/extension'
import {MOST_IN_CAPTION, MOST_IN_PICTURE, MOST_PICTURES, PICTURE_TYPES} from '../../shared/extensionPicture'
import {toOutgoing} from '../../shared/markdown'
import type {ChatApi, ExtensionPicture, Message} from './api'
import {fitsInEvent, keepBytes, loadBytes, parseCodeFile, type EncryptedFile, type Following} from './codeFiles'
import {eventIdOf, mayBeEncrypted, type ChatCore} from './core'
import {fieldsOf} from './raw'
import {trustIssueIn} from './trust'
import {within} from './until'
import {fitsInOne} from './words'

const MAX_SIDE = 20_000
const isSide = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= MAX_SIDE
const isBase64 = (value: unknown): value is string => typeof value === 'string' && /^[\w+/=-]{1,100}$/.test(value)
/** Only what opens it: it's kept and sent on, and whoever wrote it can have put anything beside that. */
const toEncrypted = ({url, key, iv, hashes}: EncryptedFile): EncryptedFile | null => {
  const [{k}, {sha256}] = [fieldsOf(key), fieldsOf(hashes)]
  return isBase64(k) && isBase64(iv) && isBase64(sha256) ? {v: 'v2', url, key: {kty: 'oct', alg: 'A256CTR', key_ops: ['encrypt', 'decrypt'], ext: true, k}, iv, hashes: {sha256}} : null
}
const parsePicture = (value: unknown): ExtensionPicture[] => {
  const {w, h, mimetype, caption, isEarlier} = fieldsOf(value)
  const found = parseCodeFile(value)
  if (!found || found.size > MOST_IN_PICTURE || !isSide(w) || !isSide(h) || !PICTURE_TYPES.includes(mimetype as string)) return []
  const file = found.file && toEncrypted(found.file)
  if (file === null) return []
  const {hash, size} = found
  return [{
    hash, size, ...(file ? {file} : {url: found.url!}), w, h, mimetype: mimetype as string,
    ...(typeof caption === 'string' && caption.trim() && caption.length <= MOST_IN_CAPTION && {caption: caption.toWellFormed()}), ...(isEarlier === true && {isEarlier}),
  }]
}
/** Somebody else can have written it, so what can't be a picture is left out. */
export const parsePictures = (value: unknown): readonly ExtensionPicture[] => (Array.isArray(value) ? value.flatMap(parsePicture).slice(0, MOST_PICTURES) : [])

/** The content of an event with these beside what it has, or as it is if it gets too long with them, which `onLeftOut` is told. */
export const withPictures = <Content extends object>(content: Content, pictures: readonly ExtensionPicture[] = [], add: (pictures: readonly ExtensionPicture[]) => object = pictures => ({pictures}), {onLeftOut}: Pick<Following, 'onLeftOut'> = {}): Content => {
  if (!pictures.length) return content
  const whole = {...content, ...add(pictures)}
  if (fitsInEvent(whole)) return whole
  onLeftOut?.('long')
  return content
}

/** So many stay at hand, or one that scrolls by would be fetched again each time. */
const MOST_AT_HAND = 12
/** For one picture, to come or to go out again. Somebody can be waiting for it before their message goes. */
const [THERE_WITHIN_MS, LATE] = [30_000, 'That took too long.']

export const createExtensionPictures = (core: Pick<ChatCore, 'engine' | 'rooms'>, files: Pick<ChatApi['extensionFiles'], 'in'>): ChatApi['extensionPictures'] => {
  const {engine} = core
  const known = new Map<string, Promise<readonly ExtensionPicture[]>>()
  const atHand = new Map<string, Promise<Blob>>()
  /** As in extensionFiles.ts, the message is asked for anew, and the server can answer with any other. So it has to be by the same person, with the same code. */
  const look = async (message: Message): Promise<readonly ExtensionPicture[]> => {
    const found = await engine.rpc.timeline.eventSource({room_id: message.roomId, event_id: eventIdOf(message), include_original: false})
    const {sender, content} = fieldsOf(JSON.parse(found.source))
    const {body, [IN_FILE]: about} = fieldsOf(content)
    const [theirs, shown] = [body, message.body].map(text => (typeof text === 'string' ? extensionsIn(text) : []))
    const isIt = sender === message.senderId && shown.length === 1 && theirs.length === 1 && theirs[0] === shown[0]
    const isWorse = trustIssueIn(core, message.roomId, found)?.level === 'warning' && message.trustIssue?.level !== 'warning'
    return isIt && !isWorse ? parsePictures(fieldsOf(about).pictures) : []
  }
  const load = (picture: ExtensionPicture): Promise<Blob> => {
    const key = JSON.stringify([picture.hash, picture.mimetype, picture.url ?? picture.file])
    const loading = atHand.get(key) ?? within(THERE_WITHIN_MS, loadBytes(engine, picture), LATE).then(bytes => new Blob([bytes], {type: picture.mimetype}))
    atHand.delete(key)
    atHand.set(key, loading) // the last one now
    if (atHand.size > MOST_AT_HAND) atHand.delete(atHand.keys().next().value!)
    loading.catch(() => atHand.delete(key))
    return loading
  }
  return {
    in: async message => {
      const {eventId, kind, roomId} = message
      if (kind === 'm.file') return (await files.in(message))?.pictures ?? []
      if (eventId === null || extensionsIn(message.body).length !== 1) return []
      const key = JSON.stringify([roomId, eventId, message.body])
      const looking = known.get(key) ?? look(message)
      known.set(key, looking)
      looking.catch(() => known.delete(key))
      return looking
    },
    load,
    copy: async (pictures, roomId, following = {}) => {
      const copies = await Promise.all(pictures.map(async (picture): Promise<ExtensionPicture[]> => {
        const {w, h, mimetype, caption, isEarlier} = picture
        try {
          const bytes = new Uint8Array(await (await load(picture)).arrayBuffer())
          return [{...await within(THERE_WITHIN_MS, keepBytes(engine, bytes, mayBeEncrypted(core, roomId), {signal: following.signal}), LATE), w, h, mimetype, ...(caption && {caption}), ...(isEarlier && {isEarlier})}]
        } catch (error) {
          following.signal?.throwIfAborted()
          console.warn('A picture of an extension doesn’t go along', error)
          following.onLeftOut?.('lost')
          return []
        }
      }))
      return copies.flat()
    },
    send: async (roomId, words, pictures, following) => {
      const {body, formatted} = toOutgoing({body: words})
      const plain = {msgtype: 'm.text', body, 'm.mentions': {}}
      const content = {...plain, ...(formatted && fitsInOne(words) && {format: 'org.matrix.custom.html', formatted_body: formatted})}
      const add = (pictures: readonly ExtensionPicture[]) => ({[IN_FILE]: {pictures}})
      // The code is in there twice otherwise, and achat goes by the text.
      const isPlain = !fitsInEvent({...content, ...add(pictures)}) && fitsInEvent({...plain, ...add(pictures)})
      await engine.rpc.messages.sendRawEvent({room_id: roomId, event_type: 'm.room.message', content: withPictures(isPlain ? plain : content, pictures, add, following)})
    },
  }
}
