import type {FileOf} from './api'
import {inTime} from './people'
import {drawSquare} from './shrink'
import {isMarked} from './words'

/** What a reminder keeps of a photo or a video. */
export interface ReminderPicture {
  kind: 'm.image' | 'm.video'
  /** A square JPEG, in base64. */
  jpeg: string
}
const KINDS: readonly unknown[] = ['m.image', 'm.video'] satisfies ReminderPicture['kind'][]

/** On a screen with three pixels for one it's a little soft. Each reminder takes 1.5 to 3.6 KB for it. */
const SIDE_PX = 64
const MOST_LETTERS = 6000
const DRAWN_WITHIN_MS = 2000

/** The height and width of a JPEG, by its parts: each says how long it is, so nothing inside of one passes for another. Null for a kind that browsers
 *  don't make. */
const sizeOf = (file: string): readonly [number, number] | null => {
  const number = (at: number) => file.charCodeAt(at) * 256 + file.charCodeAt(at + 1)
  if (number(0) !== 0xFFD8) return null
  for (let at = 2; file[at] === '\xFF'; at += 2 + number(at + 2)) {
    const kind = file.charCodeAt(at + 1)
    const isFrame = kind >= 0xC0 && kind <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(kind)
    if (isFrame) return kind <= 0xC2 ? [number(at + 5), number(at + 7)] : null
  }
  return null
}
/** Whether it's a JPEG of the size that achat makes. Others could take a lot of memory for few letters. */
const isOurs = (jpeg: string): boolean => {
  if (jpeg.length > MOST_LETTERS || !/^[A-Za-z0-9+/]+={0,2}$/.test(jpeg) || jpeg.length % 4) return false
  return !!sizeOf(atob(jpeg))?.every(side => side === SIDE_PX)
}
/** From the list of reminders. Null for anything that achat wouldn't write there. */
export const parseReminderPicture = (value: unknown): ReminderPicture | null => {
  const {kind, jpeg} = (value ?? {}) as Partial<Record<keyof ReminderPicture, unknown>>
  return KINDS.includes(kind) && typeof jpeg === 'string' && isOurs(jpeg) ? {kind: kind as ReminderPicture['kind'], jpeg} : null
}

const draw = async (file: Blob): Promise<string> => {
  const picture = await createImageBitmap(file)
  try {
    const canvas = Object.assign(document.createElement('canvas'), {width: SIDE_PX, height: SIDE_PX})
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff' // a JPEG has no transparency
    context.fillRect(0, 0, SIDE_PX, SIDE_PX)
    drawSquare(context, picture, SIDE_PX)
    return canvas.toDataURL('image/jpeg', 0.5).split(',')[1]
  } finally {
    picture.close()
  }
}

/** The pictures that this page has loaded for messages, as long as something shows them. */
export const createLoadedPictures = () => {
  const loaded = new Map<string, WeakRef<Blob>>()
  /** By all that decides what's shown: another message can name the same file, and bring another small picture with it. */
  const keyOf = ({kind, content: {source, thumbnail}}: Pick<FileOf, 'kind' | 'content'>) => JSON.stringify([kind, source, thumbnail])
  return {
    note: (of: Pick<FileOf, 'kind' | 'content'>, file: Blob | null): void => {
      for (const [one, held] of loaded) if (!held.deref()) loaded.delete(one)
      if (file) loaded.set(keyOf(of), new WeakRef(file))
    },
    /** Null if it isn't here: it's never fetched for this. */
    forReminder: async ({kind, attachment, content}: FileOf): Promise<ReminderPicture | null> => {
      const file = KINDS.includes(kind) && !isMarked({attachment}) ? loaded.get(keyOf({kind, content}))?.deref() : undefined
      if (!file) return null
      return parseReminderPicture({kind, jpeg: await inTime(draw(file), '', DRAWN_WITHIN_MS)})
    },
  }
}
export type LoadedPictures = ReturnType<typeof createLoadedPictures>
