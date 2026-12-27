import type {ChatCore} from './core'
import {takeOutLocation} from './placeInFile'

/** Whether a file says where it was taken. `known` can be taken out. `unclear` means that it may say so
 *  in a way that achat can't read, so it can't be taken out either. */
export type PlaceIn = 'none' | 'known' | 'unclear'

/** The place where a photo or video was taken, which phones write into the file. */
export interface Location {
  /** Can take many seconds for a large video. Rejects when `signal` aborts. */
  look(file: File, signal?: AbortSignal): Promise<PlaceIn>
  /** Whether files sent to this room keep it. They don't unless someone chose so. */
  isKept(roomId: string): Promise<boolean>
  /** Goes for everything sent from now on, and on this person's other devices. Rejects if it couldn't be
   *  saved, and then holds until achat closes. */
  keep(roomId: string, keep: boolean): Promise<void>
}

const SETTING = 'dev.achat.photo_location'
/** More than long enough for a saved choice to come back with a sync. */
const RETURN_MS = 60_000

/** What the server has for a room. Each choice has its own `id`, or an old one that comes late couldn't be told
 *  from the newest. */
type Setting = {keep?: unknown; id?: unknown} | null

interface Choice {
  keep: boolean
  id: string
  /** What the engine had when this was chosen. Undefined if that couldn't be read. */
  before: Promise<Setting | undefined>
  savedAt: number | null
}

export const createLocation = ({engine}: ChatCore): Location => {
  const {room_state: state} = engine.rpc
  /** Choices the server doesn't have yet, or hasn't sent back. */
  const chosen = new Map<string, Choice>()
  /** Of every choice made here. */
  const ids = new Set<unknown>()
  let saving: Promise<unknown> = Promise.resolve()
  // One after the other, so that the last one stays. By its turn there can be a newer one, or it was saved
  // already: again would undo what another device said since.
  const save = (roomId: string, choice: Choice) => {
    const done = saving.then(async () => {
      if (choice.savedAt !== null || chosen.get(roomId) !== choice) return
      await state.setAccountData({room_id: roomId, event_type: SETTING, content: {keep: choice.keep, id: choice.id}})
      choice.savedAt = Date.now()
    })
    saving = done.catch(() => {})
    return done
  }
  /** What this device last heard from the server, which can be older than what was chosen here. */
  const read = (roomId: string) => state.accountData({room_id: roomId, event_type: SETTING}).catch(() => undefined) as Promise<Setting | undefined>
  const isKept = async (roomId: string): Promise<boolean> => {
    const choice = chosen.get(roomId)
    const [setting, before] = [await read(roomId), await choice?.before]
    if (chosen.get(roomId) !== choice) return isKept(roomId) // something was chosen or came back meanwhile
    const onServer = setting?.keep === true
    if (!choice) return onServer
    if (setting?.id === choice.id) {
      chosen.delete(roomId)
      return onServer
    }
    // Another device said something since, before this yes or after it.
    const isOlder = ids.has(setting?.id) || JSON.stringify(setting) === JSON.stringify(before)
    if (choice.keep && (setting === undefined || !isOlder)) return onServer
    if (choice.savedAt === null) {
      void save(roomId, choice).catch(() => {})
      return choice.keep
    }
    // A no counts until it's back. A yes that takes longer than that is in doubt.
    const age = Date.now() - choice.savedAt
    return choice.keep && age >= 0 && age < RETURN_MS
  }

  return {
    look: async (file, signal) => {
      const {file: cleaned, unclear} = await takeOutLocation(file, signal)
      return unclear ? 'unclear' : cleaned === file ? 'none' : 'known'
    },
    isKept,
    keep: async (roomId, keep) => {
      const choice: Choice = {keep, id: crypto.randomUUID(), before: read(roomId), savedAt: null}
      ids.add(choice.id)
      chosen.set(roomId, choice)
      await save(roomId, choice)
    },
  }
}
