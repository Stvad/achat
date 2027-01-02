import {pictureSize} from './pictureSize'
import {charsetOf, readPage, type PageWords} from './readPage'

/** What to ask, and where in the answer things are: a path such as `owner.avatar_url`. Without `fields` it's a page. */
export interface Asked {
  address: string
  fields?: Partial<Record<keyof PageWords, string>>
}
/** The words first, and then the picture, if there is one. */
export type Told = 'ready' | {title: string; description: string} | {picture: ArrayBuffer} | 'done'

/** Most say what's wanted in the first part. The rest isn't loaded. */
const MOST_OF_PAGE = 600_000
const MOST_OF_PICTURE = 5_000_000
/** A small file can unpack into a picture that takes all memory there is. A phone's photo has up to 50 million. */
const MOST_PIXELS = 50_000_000
/** Far more than is shown, and than anybody would write. */
const LONGEST = 1000
/** Three times as wide as a card shows it, for sharp screens. */
const SIDE_PX = 400

const LOCAL = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|private|home\.arpa)$/
/** Whether it's somewhere on the internet, as far as the address says: no number, no name without a dot, and none that's only for a home or a
 *  company. And only https, without a name and a password. */
export const isPublic = (address: string): boolean => {
  if (!URL.canParse(address)) return false
  const {protocol, username, password, hostname} = new URL(address)
  const name = hostname.replace(/\.$/, '')
  return protocol === 'https:' && !username && !password && name.includes('.') && !/^[\d.]+$/.test(name) && !name.startsWith('[') && !LOCAL.test(name)
}

/** As little as possible, and nothing about who asks. That it's achat can't be left out: the browser says so itself (`Origin`). */
const ask = async (address: string, load: typeof fetch): Promise<Response> => {
  if (!isPublic(address)) throw new Error('This address isn’t on the internet.')
  const answer = await load(address, {credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store'})
  if (!answer.ok || !isPublic(answer.url)) throw new Error(`It answered with ${answer.status}.`)
  return answer
}

/** At most so many bytes. What's longer is cut, or refused. */
const bytesOf = async (answer: Response, most: number, isCut: boolean): Promise<Uint8Array<ArrayBuffer>> => {
  const reader = answer.body!.getReader()
  const pieces: Uint8Array[] = []
  let size = 0
  for (;;) {
    const {done, value} = await reader.read()
    if (done) break
    pieces.push(value)
    size += value.length
    if (size < most) continue
    void reader.cancel().catch(() => {})
    if (!isCut) throw new Error('It’s too large.')
    break
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const piece of pieces) {
    all.set(piece, at)
    at += piece.length
  }
  return all
}

const textOf = (bytes: Uint8Array<ArrayBuffer>, contentType: string): string => {
  const charset = charsetOf(contentType, new TextDecoder('latin1').decode(bytes.subarray(0, 2000)))
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes) // nobody knows that one
  }
}

const at = (value: unknown, path: string | undefined): string => {
  if (path === undefined) return ''
  const found = path.split('.').reduce<unknown>((part, name) => (typeof part === 'object' && part !== null && Object.hasOwn(part, name) ? (part as Record<string, unknown>)[name] : null), value)
  return typeof found === 'string' ? found : ''
}

const wordsOf = async ({address, fields}: Asked, load: typeof fetch): Promise<PageWords> => {
  const answer = await ask(address, load)
  const type = answer.headers.get('content-type') ?? ''
  if (!fields && !/^(text\/html|application\/xhtml\+xml)\b/i.test(type)) throw new Error('It’s no page.')
  const text = textOf(await bytesOf(answer, MOST_OF_PAGE, !fields), fields ? 'charset=utf-8' : type)
  if (!fields) return readPage(text, answer.url)
  const said = JSON.parse(text) as unknown
  return {title: at(said, fields.title), description: at(said, fields.description), picture: at(said, fields.picture) || null}
}

/** Drawn again, so that it's small, and nothing but a picture. On white, because JPEG has no see-through parts. */
const drawn = async (bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> => {
  const picture = await createImageBitmap(new Blob([bytes]))
  try {
    const scale = Math.min(1, SIDE_PX / Math.max(picture.width, picture.height))
    const [width, height] = [picture.width, picture.height].map(side => Math.max(1, Math.round(side * scale)))
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    context.drawImage(picture, 0, 0, width, height)
    return await (await canvas.convertToBlob({type: 'image/jpeg', quality: .8})).arrayBuffer()
  } finally {
    picture.close()
  }
}

/** Asks that one address, and the one of its picture. Everything that it tells is made here anew, and short. */
export const readLink = async (asked: Asked, tell: (told: Exclude<Told, string>) => void, {load = fetch, draw = drawn}: {load?: typeof fetch; draw?: typeof drawn} = {}): Promise<void> => {
  const {title, description, picture} = await wordsOf(asked, load)
  const isShown = !!(title.trim() || description.trim())
  if (isShown) tell({title: title.slice(0, LONGEST), description: description.slice(0, LONGEST)})
  if (picture === null) return
  const bytes = await bytesOf(await ask(picture, load), MOST_OF_PICTURE, false)
  const size = pictureSize(bytes)
  if (!size || size.width * size.height > MOST_PIXELS) throw new Error('It’s no picture, or too large.')
  tell({picture: await draw(bytes)})
}
