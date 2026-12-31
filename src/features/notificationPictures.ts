import type {RoomSummary} from '@/chat/api'
import type {Kept} from './messagePush'
import {hueOf, initialsOf} from '@/app/pictureText'
import {isApple} from './pushTrouble'

/** The newest. A bridge brings in many chats, and somebody can write in one again after a year. The others' notifications show achat's icon.
 *  Fewer on iPhones and iPads: Safari can only make PNG, which takes ten times the space. */
const most = () => (isApple() ? 30 : 500)
/** Android shows it at 64 dp, and a sharp screen has three pixels for each. */
const SIZE_PX = 192
/** For one picture. The others wait for it. */
const PATIENCE_MS = 20_000
/** After so many that can't be had, the server or the connection has trouble, and the others wait for `retry`. */
const FAILURES = 3
/** As in Picture.css. */
const HUE_DEGREES = [10, 45, 90, 150, 190, 225, 270, 325]
/** How round the corners are. */
const [PERSON, GROUP] = [0.5, 0.3]

type Room = Pick<RoomSummary, 'id' | 'name' | 'direct' | 'personId' | 'picture' | 'lastActivity'> & {
  /** What one's own extension wants there instead: an emoji, or letters. */
  sign?: string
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
interface Drawn {
  icon: string
  /** What it's drawn from. Another one needs a new picture. */
  source: string
  /** Letters, because the picture couldn't be had, or a sign. */
  isStandIn: boolean
}
const sourceOf = (room: Room, picture = pictureOf(room)) => JSON.stringify([room.direct, picture ?? [lettersOf(room), hueOf(room.personId ?? room.id)]])
const newest = (rooms: readonly Room[]) => rooms.toSorted((a, b) => b.lastActivity - a.lastActivity).slice(0, most())

const inTime = <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('It took too long.')), PATIENCE_MS) })]).finally(() => clearTimeout(timer))
}

/** Leaves a picture of each room for the service worker (public/sw.js), which can't get any: the homeserver
 *  gives them only to who is signed in. */
export const createPictureKeeper = (urlOf: (picture: string) => Promise<string>, draw: Draw = drawPicture) => {
  /** What there are pictures for, or will be once `drawing` is through. */
  let done = ''
  /** Since the last `follow` that had something to do. Known at once, because a round with hundreds takes minutes. */
  let hasFailed = false
  let drawing = Promise.resolve()
  /** Pictures that couldn't be had, the last one last. The next time they come after all others, or a few could be in the way of the rest for ever. */
  const failed = new Set<string>()
  /** Ends early once these aren't the rooms to draw any more: with hundreds, what's new can't wait for the rest. */
  const keepAll = async (cache: Kept, rooms: readonly Room[], isCurrent: () => boolean): Promise<void> => {
    const before = [...failed]
    const turnOf = (picture: string | null) => (picture === null ? 0 : before.indexOf(picture) + 2) // first what needs no download
    // Without a picture or letters, achat's icon says more.
    const wanted = new Map(rooms.filter(room => pictureOf(room) ?? lettersOf(room)).toSorted((a, b) => turnOf(pictureOf(a)) - turnOf(pictureOf(b))).map(room => [PLACE + encodeURIComponent(room.id), room]))
    for (const path of await cache.keys()) if (path.startsWith(PLACE) && !wanted.has(path)) await cache.delete(path)
    let failures = 0
    const get = async (room: Room, picture: string): Promise<string | null> => {
      if (failures >= FAILURES) return null
      failed.delete(picture)
      try {
        return await draw(room, await inTime(urlOf(picture)))
      } catch {
        failures++
        hasFailed = true
        failed.add(picture)
        return null
      }
    }
    for (const [place, room] of wanted) {
      if (!isCurrent()) return
      const kept = await (await cache.match(place))?.json() as Drawn | undefined
      if (kept?.source === sourceOf(room)) continue
      const put = (icon: string, source: string, isStandIn: boolean) => cache.put(place, Response.json({icon, source, isStandIn} satisfies Drawn))
      const picture = pictureOf(room)
      const icon = picture === null ? await draw(room, null) : await get(room, picture)
      // Perhaps offline, or a picture the browser can't read. An old one says more than letters.
      const letters = sourceOf(room, null)
      if (icon) await put(icon, sourceOf(room), room.sign !== undefined)
      else if (lettersOf(room) && (!kept || (kept.isStandIn && kept.source !== letters))) await put(await draw(room, null), letters, true)
    }
  }
  return {
    /** Does nothing unless a picture or a name changed. `opened` is from when the rooms were read: nothing written to it comes back
     *  after signing out. */
    follow: (rooms: readonly Room[], opened: Promise<Kept>): Promise<void> => {
      const now = newest(rooms)
      const needed = now.map(room => room.id + sourceOf(room) + sourceOf(room, null)).toSorted().join()
      if (needed === done) return drawing
      done = needed
      hasFailed = false
      opened.catch(() => {})
      return drawing = drawing.then(async () => {
        if (done !== needed) return // there's more to do by now
        await opened.then(cache => keepAll(cache, now, () => done === needed)).catch(error => {
          console.warn('Pictures not saved for notifications', error)
          hasFailed = true
        })
      })
    },
    /** Has the next `follow` try again what failed. */
    retry: () => { if (hasFailed) done = '' },
    /** For when they have been deleted. */
    forget: () => { done = '' },
  }
}
