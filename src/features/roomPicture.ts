import {stayOpen} from '@/app/stayOpen'
import type {ChatApi} from '@/chat/api'
import {keepFile, toFile} from './keptFile'

const PART = 'room-picture'

export interface Chosen {
  id: number
  file: File
  /** Then it's gone if achat closes. */
  unkept?: boolean
}
export interface RoomPictures {
  subscribe(listener: () => void): () => void
  of(roomId: string): Chosen | null
  /** Null once it's saved, or nobody wants it. */
  choose(roomId: string, file: File | null): void
}

/** By where they're kept: a room around an old message has a chat object of its own, but the same drafts. */
const all = new WeakMap<ChatApi['drafts'], RoomPictures>()
export const roomPicturesOf = ({drafts}: Pick<ChatApi, 'drafts'>): RoomPictures => {
  if (!all.has(drafts)) all.set(drafts, createRoomPictures({drafts}))
  return all.get(drafts)!
}

/** Pictures chosen for rooms and not saved yet, kept outside the page and on the device. */
export const createRoomPictures = ({drafts: {files}}: Pick<ChatApi, 'drafts'>): RoomPictures => {
  const listeners = new Set<() => void>()
  const chosen = new Map<string, Chosen>()
  /** Rooms where someone chose or cancelled before achat had looked at what's on the device. */
  const decided = new Set<string>()
  /** What to do when one goes that isn't on the device. */
  const onlyHere = new Map<number, () => void>()

  const set = (roomId: string, picture: Chosen) => {
    chosen.set(roomId, picture)
    listeners.forEach(listener => listener())
  }
  const drop = (roomId: string, id: number) => {
    onlyHere.get(id)?.()
    onlyHere.delete(id)
    void files.drop(PART, roomId, id)
  }
  const keep = async (roomId: string, {id, file}: Chosen) => {
    const isKept = keepFile(files, PART, roomId, id, file)
    const isSafe = async () => await isKept || chosen.get(roomId)?.id !== id
    const letClose = stayOpen({unsent: true, handOver: async () => (await isSafe() ? null : {name: file.name, file})})
    if (await isSafe()) return letClose()
    onlyHere.set(id, letClose)
    set(roomId, {id, file, unkept: true})
  }

  files.all(PART).then(found => found.forEach(({place: roomId, id, pieces: [piece]}) => {
    const [file, now] = [toFile(piece), chosen.get(roomId)]
    if (now?.id === id) return
    if (!file || decided.has(roomId)) return drop(roomId, id)
    if (now) drop(roomId, now.id)
    set(roomId, {id, file})
  })).catch(error => console.warn('A picture that wasn’t saved couldn’t be brought back', error))

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    of: roomId => chosen.get(roomId) ?? null,
    choose: (roomId, file) => {
      decided.add(roomId)
      const before = chosen.get(roomId)
      chosen.delete(roomId)
      if (before) drop(roomId, before.id)
      if (!file) return listeners.forEach(listener => listener())
      const picture = {id: files.newId(), file}
      set(roomId, picture)
      void keep(roomId, picture)
    },
  }
}
