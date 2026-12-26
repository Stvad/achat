import type {RoomSummary} from '@/chat/api'
import {hueOf, initialsOf} from '@/app/pictureText'

/** Those somebody most likely writes in. The others' notifications show achat's icon. */
const MOST = 30
/** Android shows it at 64 dp, and a sharp screen has three pixels for each. */
const SIZE_PX = 192
/** As in Picture.css. */
const HUES = [10, 45, 90, 150, 190, 225, 270, 325]
/** How round the corners are. */
const [PERSON, GROUP] = [0.5, 0.3]

type Room = Pick<RoomSummary, 'id' | 'name' | 'direct' | 'personId' | 'picture' | 'lastActivity'>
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
    const hue = HUES[hueOf(room.personId ?? room.id)]
    context.fillStyle = `hsl(${hue} 38% 84%)`
    context.fillRect(0, 0, SIZE_PX, SIZE_PX)
    Object.assign(context, {fillStyle: `hsl(${hue} 45% 26%)`, font: `600 ${SIZE_PX * 0.4}px system-ui, sans-serif`, textAlign: 'center', textBaseline: 'middle'})
    context.fillText(initialsOf(room.name), SIZE_PX / 2, SIZE_PX * 0.53)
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
/** What it's drawn from. Another one needs a new picture. */
const sourceOf = ({name, direct, picture}: Room) => JSON.stringify([direct, picture ?? initialsOf(name)])
const newest = (rooms: readonly Room[]) => rooms.toSorted((a, b) => b.lastActivity - a.lastActivity).slice(0, MOST)

/** Changes when `keepPictures` has something to do. */
export const picturesNeeded = (rooms: readonly Room[]): string => newest(rooms).map(room => room.id + sourceOf(room)).toSorted().join()

/** Leaves a picture of each room for the service worker (public/sw.js), which can't get any: the homeserver
 *  gives them only to who is signed in. Says whether that worked for all of them. */
export const keepPictures = async (cache: Cache, rooms: readonly Room[], urlOf: (picture: string) => Promise<string>, draw: Draw = drawPicture): Promise<boolean> => {
  const wanted = new Map(newest(rooms).map(room => [PLACE + encodeURIComponent(room.id), room]))
  for (const {url} of await cache.keys()) {
    const {pathname} = new URL(url)
    if (pathname.startsWith(PLACE) && !wanted.has(pathname)) await cache.delete(pathname)
  }
  let isComplete = true
  for (const [place, room] of wanted) {
    const kept = await (await cache.match(place))?.json() as {source: string | null} | undefined
    if (kept?.source === sourceOf(room)) continue
    const put = async (address: string | null, source: string | null) => cache.put(place, Response.json({icon: await draw(room, address), source}))
    try {
      await put(room.picture && await urlOf(room.picture), sourceOf(room))
    } catch {
      isComplete = false
      // Perhaps offline, or a picture the browser can't read. An old one says more than letters.
      if (!kept) await put(null, null)
    }
  }
  return isComplete
}
