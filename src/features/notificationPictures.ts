import type {RoomSummary} from '@/chat/api'
import {hueOf, initialsOf} from '@/app/pictureText'

/** Those somebody most likely writes in. The others' notifications show achat's icon. */
const MOST = 30
/** Android shows it at 64 dp, and a sharp screen has three pixels for each. */
const SIZE_PX = 192
/** For one picture. The others wait for it. */
const PATIENCE_MS = 20_000
/** As in Picture.css. */
const HUE_DEGREES = [10, 45, 90, 150, 190, 225, 270, 325]
/** How round the corners are. */
const [PERSON, GROUP] = [0.5, 0.3]

type Room = Pick<RoomSummary, 'id' | 'name' | 'direct' | 'personId' | 'picture' | 'lastActivity'> & {
  /** What one's own extension wants there instead: an emoji, or letters. */
  sign?: string
  /** False while it can't be asked. Then the one from before stays. */
  isSignSure?: boolean
}
const lettersOf = ({sign, name}: Room) => sign ?? initialsOf(name)
const pictureOf = ({sign, picture}: Room) => (sign === undefined ? picture : null)
/** `address` is of the room's picture. Rejects if it can't be drawn. */
export type Draw = (room: Room, address: string | null) => Promise<string>

/** Phones show a notification's picture as it is, so it brings its own shape. */
export const drawPicture: Draw = async (room, address) => {
  const canvas = Object.assign(document.createElement('canvas'), {width: SIZE_PX, height: SIZE_PX})
  const context = canvas.getContext('2d')!
  context.beginPath()
  context.roundRect(0, 0, SIZE_PX, SIZE_PX, SIZE_PX * (room.direct ? PERSON : GROUP))
  context.clip()
  if (address === null) {
    const hue = HUE_DEGREES[hueOf(room.personId ?? room.id)]
    context.fillStyle = `hsl(${hue} 38% 84%)`
    context.fillRect(0, 0, SIZE_PX, SIZE_PX)
    Object.assign(context, {fillStyle: `hsl(${hue} 45% 26%)`, font: `600 ${SIZE_PX * 0.4}px system-ui, sans-serif`, textAlign: 'center', textBaseline: 'middle'})
    context.fillText(lettersOf(room), SIZE_PX / 2, SIZE_PX * 0.53)
  } else {
    const image = new Image()
    image.src = address
    await image.decode()
    const scale = SIZE_PX / Math.min(image.naturalWidth, image.naturalHeight)
    const [width, height] = [image.naturalWidth * scale, image.naturalHeight * scale]
    context.drawImage(image, (SIZE_PX - width) / 2, (SIZE_PX - height) / 2, width, height)
  }
  return canvas.toDataURL('image/webp', 0.85) // or PNG where the browser can't make that
}

const PLACE = '/picture/'
interface Kept {
  icon: string
  /** What it's drawn from. Another one needs a new picture. */
  source: string
  /** Letters, because the picture couldn't be had, or a sign. */
  isStandIn: boolean
  sign?: string
}
const sourceOf = (room: Room, picture = pictureOf(room)) => JSON.stringify([room.direct, picture ?? [lettersOf(room), hueOf(room.personId ?? room.id)]])
const newest = (rooms: readonly Room[]) => rooms.toSorted((a, b) => b.lastActivity - a.lastActivity).slice(0, MOST)

const inTime = <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('It took too long.')), PATIENCE_MS) })]).finally(() => clearTimeout(timer))
}

/** Says whether it has all of them. */
const keepAll = async (cache: Cache, rooms: readonly Room[], urlOf: (picture: string) => Promise<string>, draw: Draw): Promise<boolean> => {
  // Without a picture or letters, achat's icon says more.
  const placeOf = ({id}: Room) => PLACE + encodeURIComponent(id)
  const now = await Promise.all(rooms.map(async room => (room.isSignSure !== false || room.sign !== undefined ? room
    : {...room, sign: (await cache.match(placeOf(room)).then(kept => kept?.json() as Promise<Kept> | undefined))?.sign})))
  const wanted = new Map(now.filter(room => pictureOf(room) ?? lettersOf(room)).toSorted((a, b) => Number(!!pictureOf(a)) - Number(!!pictureOf(b))).map(room => [placeOf(room), room])) // first what needs no download
  for (const {url} of await cache.keys()) {
    const {pathname} = new URL(url)
    if (pathname.startsWith(PLACE) && !wanted.has(pathname)) await cache.delete(pathname)
  }
  let isComplete = true
  for (const [place, room] of wanted) {
    const kept = await (await cache.match(place))?.json() as Kept | undefined
    if (kept?.source === sourceOf(room)) continue
    const put = async (address: string | null, source: string, isStandIn: boolean) =>
      cache.put(place, Response.json({icon: await draw(room, address), source, isStandIn, sign: room.sign} satisfies Kept))
    try {
      const picture = pictureOf(room)
      await put(picture && await inTime(urlOf(picture)), sourceOf(room), room.sign !== undefined)
    } catch {
      isComplete = false
      // Perhaps offline, or a picture the browser can't read. An old one says more than letters.
      const letters = sourceOf(room, null)
      if (lettersOf(room) && (!kept || (kept.isStandIn && kept.source !== letters))) await put(null, letters, true)
    }
  }
  return isComplete
}

/** Leaves a picture of each room for the service worker (public/sw.js), which can't get any: the homeserver
 *  gives them only to who is signed in. */
export const createPictureKeeper = (open: () => Promise<Cache>, urlOf: (picture: string) => Promise<string>, draw: Draw = drawPicture) => {
  /** What there are pictures for, or will be once `drawing` is through. */
  let done = ''
  let hasFailed = false
  let drawing = Promise.resolve()
  return {
    /** Does nothing unless a picture or a name changed. */
    follow: (rooms: readonly Room[]): Promise<void> => {
      const now = newest(rooms)
      const needed = now.map(room => room.id + sourceOf(room) + sourceOf(room, null) + (room.isSignSure ?? true)).toSorted().join()
      if (needed === done) return drawing
      done = needed
      hasFailed = false
      const opened = open()
      opened.catch(() => {})
      return drawing = drawing.then(async () => {
        if (done !== needed) return // there's more to do by now
        const isComplete = await opened.then(cache => keepAll(cache, now, urlOf, draw)).catch(error => {
          console.warn('Pictures not saved for notifications', error)
          return false
        })
        if (done === needed) hasFailed = !isComplete
      })
    },
    /** Has the next `follow` try again what failed. */
    retry: () => { if (hasFailed) done = '' },
    /** For when they have been deleted. */
    forget: () => { done = '' },
  }
}
