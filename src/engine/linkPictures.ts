import type {UrlPreviewView} from './generated/protocol'

/** No server can have this name. */
const HERE = 'achat.invalid'
const START = `mxc://${HERE}/`
/** Whether it's the address of one of these. The engine would ask the homeserver for any other, and that one another server. */
export const isLinkPicture = (address: string): boolean => address.startsWith(START)
const ASKS = new RegExp(`/media/(?:v\\d+/|r0/)?(?:download|thumbnail)/${HERE.replace('.', '\\.')}/([^/?]+)`)

const IS_UPLOAD = /\/media\/.*upload/
/** After that, the message goes without the picture. */
const UPLOADED_WITHIN_MS = 60_000

interface Lent {
  id: string
  picture: Uint8Array<ArrayBuffer>
  /** The engine has it. */
  isTaken: boolean
  uploaded: PromiseWithResolvers<void>
}

/**
 * The engine puts the picture of a link's preview into a message only from an address that it can load it from, and then encrypts it and uploads
 * it itself. A picture that achat has made has no address yet, and on the server it would be readable. So it gets one that leads nowhere, and the
 * engine's request for it is answered here. No such request goes out, also once the picture is gone.
 */
export const answerForLinkPictures = (send: typeof fetch) => {
  /** One after the other. The engine doesn't say which picture it uploads, so this goes by the size, which encrypting doesn't change, and two can
   *  be as large. */
  let lent: Lent | null = null
  let last: Promise<unknown> = Promise.resolve()
  const isItsUpload = async ({picture}: Lent, input: RequestInfo | URL, init?: RequestInit): Promise<boolean> =>
    (await (input instanceof Request ? input.clone() : new Response(init?.body)).blob()).size === picture.length
  return {
    fetch: (async (input, init) => {
      const {href, pathname} = new URL(input instanceof Request ? input.url : input)
      const [, id] = ASKS.exec(pathname) ?? []
      if (id === undefined) {
        const one = lent
        if (!one?.isTaken || !IS_UPLOAD.test(pathname) || !await isItsUpload(one, input, init)) return send(input, init)
        try {
          const answer = await send(input, init)
          if (answer.ok) one.uploaded.resolve()
          else one.uploaded.reject(new Error(`The server answered with ${answer.status}.`))
          return answer
        } catch (error) {
          one.uploaded.reject(error)
          throw error
        }
      }
      const one = lent?.id === id ? lent : null
      if (one) one.isTaken = true
      const answer = one ? new Response(one.picture, {headers: {'content-type': 'image/jpeg'}}) : Response.json({errcode: 'M_NOT_FOUND', error: 'It isn’t here'}, {status: 404})
      return Object.defineProperty(answer, 'url', {value: href}) // the engine crashes without an address
    }) as typeof fetch,
    /** Gives the address by which the engine knows the picture, once it's on the server. Before, a message with it would wait for that. `prepare` only
     *  has the engine begin. */
    lend: (picture: Uint8Array<ArrayBuffer>, prepare: (address: string) => Promise<unknown>): Promise<string> => {
      const turn = last.then(async () => {
        const id = crypto.randomUUID()
        const uploaded = Promise.withResolvers<void>()
        lent = {id, picture, isTaken: false, uploaded}
        const timer = setTimeout(() => uploaded.reject(new Error('The picture of a link took too long.')), UPLOADED_WITHIN_MS)
        try {
          await Promise.all([prepare(START + id), uploaded.promise])
        } finally {
          clearTimeout(timer)
          lent = null
        }
        return START + id
      })
      last = turn.catch(() => {})
      return turn
    },
  }
}

/** As the engine wants it. It leaves out of a message what isn't there. */
export const previewFor = (given: Pick<UrlPreviewView, 'url' | 'title' | 'description' | 'image'>): UrlPreviewView => ({
  ...given, image_mime: given.image && 'image/jpeg', image_width: null, image_height: null, site_name: null, video: null, theme_color: null, card: null, author_name: null, post: null,
})
