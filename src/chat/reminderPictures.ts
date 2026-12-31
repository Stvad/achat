import type {FileOf} from './api'
import {isMarked} from './words'

/** What a reminder about a photo or a video keeps of it, because asking the server for the file later could tell it which message the reminder is about. */
export interface ReminderPicture {
  kind: 'm.image' | 'm.video'
  /** A square JPEG, in base64. */
  jpeg: string
}
const KINDS: readonly unknown[] = ['m.image', 'm.video'] satisfies ReminderPicture['kind'][]

/** On a screen with three pixels for one it's a little soft. Each reminder takes 1.5 to 3.6 KB for it. */
const SIDE_PX = 64
const SIDE = String.fromCharCode(SIDE_PX)
const MOST_LETTERS = 6000
const DRAWN_WITHIN_MS = 2000

/** Whether it's a JPEG of the size that achat makes. Others could take a lot of memory for few letters. */
const isOurs = (jpeg: string): boolean => {
  if (jpeg.length > MOST_LETTERS || !/^[A-Za-z0-9+/]+={0,2}$/.test(jpeg) || jpeg.length % 4) return false
  const file = atob(jpeg)
  // Its first frame: FF C0 to FF C2, two bytes for a length, how many bits a colour has, then the height and the width in two bytes each.
  const frame = file.search(/\xFF[\xC0-\xC2]/)
  return file.startsWith('\xFF\xD8\xFF') && frame > 0 && file.slice(frame + 5, frame + 9) === `\0${SIDE}\0${SIDE}`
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
    const cut = Math.min(picture.width, picture.height)
    context.drawImage(picture, (picture.width - cut) / 2, (picture.height - cut) / 2, cut, cut, 0, 0, SIDE_PX, SIDE_PX)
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
    /** For a reminder about this message. Null if it isn't of a photo or video, if its sender hid it, or if it isn't here: it's never fetched for this. */
    forReminder: async ({kind, attachment, content}: FileOf): Promise<ReminderPicture | null> => {
      const file = KINDS.includes(kind) && !isMarked({attachment}) ? loaded.get(keyOf({kind, content}))?.deref() : undefined
      if (!file) return null
      const late = new Promise<undefined>(resolve => { setTimeout(resolve, DRAWN_WITHIN_MS) })
      return parseReminderPicture({kind, jpeg: await Promise.race([draw(file), late]).catch(() => null)})
    },
  }
}
export type LoadedPictures = ReturnType<typeof createLoadedPictures>
