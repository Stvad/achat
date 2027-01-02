import type {UrlPreviewView} from './generated/protocol'

/** No server can have this name. */
const HERE = 'achat.invalid'
const START = `mxc://${HERE}/`
/** Whether it's the address of one of these. The engine would ask the homeserver for any other, and that one another server. */
export const isLinkPicture = (address: string): boolean => address.startsWith(START)
const ASKS = new RegExp(`/media/(?:v\\d+/|r0/)?(?:download|thumbnail)/${HERE.replace('.', '\\.')}/([^/?]+)`)

/**
 * The engine puts the picture of a link's preview into a message only from an address that it can load it from, and then encrypts it and uploads
 * it itself. A picture that achat has made has no address yet, and on the server it would be readable. So it gets one that leads nowhere, and the
 * engine's request for it is answered here. No such request goes out, also once the picture is gone.
 */
export const answerForLinkPictures = (send: typeof fetch) => {
  const pictures = new Map<string, Uint8Array<ArrayBuffer>>()
  return {
    fetch: (async (input, init) => {
      const {href, pathname} = new URL(input instanceof Request ? input.url : input)
      const [, id] = ASKS.exec(pathname) ?? []
      if (id === undefined) return send(input, init)
      const picture = pictures.get(id)
      const answer = picture ? new Response(picture, {headers: {'content-type': 'image/jpeg'}}) : Response.json({errcode: 'M_NOT_FOUND', error: 'It isn’t here'}, {status: 404})
      return Object.defineProperty(answer, 'url', {value: href}) // the engine crashes without an address
    }) as typeof fetch,
    /** Lends the picture to the engine until `whileThere` is done. What the engine has uploaded by then, it knows by this address. */
    lend: async (picture: Uint8Array<ArrayBuffer>, whileThere: (address: string) => Promise<unknown>): Promise<string> => {
      const id = crypto.randomUUID()
      const address = START + id
      pictures.set(id, picture)
      try {
        await whileThere(address)
      } finally {
        pictures.delete(id)
      }
      return address
    },
  }
}

/** As the engine wants it. It leaves out of a message what isn't there. */
export const previewFor = (given: Pick<UrlPreviewView, 'url' | 'title' | 'description' | 'image'>): UrlPreviewView => ({
  ...given, image_mime: given.image && 'image/jpeg', image_width: null, image_height: null, site_name: null, video: null, theme_color: null, card: null, author_name: null, post: null,
})
