import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {ChatApi, OutgoingAttachment} from '@/chat/api'
import type {Drafts} from '@/chat/drafts'
import {emptyStorage, failNowAndThen, loadDrafts, turn} from '@/chat/storage.testing'
import {createThreads} from '@/chat/threads'
import {placeOf} from '@/chat/timeline'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import {readPages, webmBlock, webmHead} from './oggOpus.testing'
import {createRecorder, type Capture, type Microphone, type Recorder, type Recording} from './recorder'

// Voice messages on a device where achat closes at any moment, and is opened again. Each one that
// somebody recorded is sent, or thrown away by them, or it's still there, where they recorded it.

/** Two rooms, and a thread in one of them. The thread has a recorder of its own, and the same microphone. */
const PLACES = [{room: '!a', thread: null}, {room: '!b', thread: null}, {room: '!a', thread: '$t'}].map(place => ({...place, name: placeOf(place.room, place.thread)}))
type Place = (typeof PLACES)[number]

const SOUND = 0xfc // 20 ms in one frame
interface Recorded {
  no: number
  place: string
  /** What the microphone gave: the number of each piece that has sound in it. */
  sound: number[]
  /** Those that were on the device for sure when achat closed. Null while it's open where it was recorded. */
  safe: Set<number> | null
  written: Set<number>
  is: 'here' | 'asked' | 'sent' | 'thrown away'
  /** It has been shown since achat opened, so it must not disappear. */
  shown: boolean
  /** Whether the device was asked to forget it, and has. */
  forgetting: 'no' | 'asked' | 'done'
}

const read = (file: File, bytes: ArrayBuffer): {no: number; sound: number[]} => {
  expect(file.type).toBe('audio/ogg')
  const packets = readPages(new Uint8Array(bytes)).slice(2).flatMap(page => page.packets)
  expect(new Set(packets.map(([, no]) => no)).size, 'one recording only').toBe(1)
  return {no: packets[0][1], sound: packets.map(([,, piece]) => piece)}
}

const step = fc.record({
  act: fc.oneof({weight: 8, arbitrary: fc.constant('answer' as const)}, {weight: 3, arbitrary: fc.constant('piece' as const)}, {weight: 2, arbitrary: fc.constant('wait' as const)},
    {weight: 7, arbitrary: fc.constantFrom('start', 'start', 'send', 'finish', 'discard', 'interrupt', 'close', 'look')}),
  pick: fc.nat(11), ok: mostly,
})
/** What the buttons allow, and leaving a room. */
const POSSIBLE: Record<string, readonly Recording['phase'][]> = {
  start: ['none'], finish: ['asking', 'recording'], send: ['recording', 'review'], discard: ['asking', 'recording', 'finishing', 'review'],
}

fuzz('sends a recording, throws it away when asked, or still has it, however often achat closes', 100, fc.asyncProperty(
  fc.array(step, {size: 'max', maxLength: 80}), fc.array(fc.boolean(), {minLength: 1, maxLength: 8}), async (steps, fails) => {
    vi.useFakeTimers({toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date']})
    emptyStorage()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    failNowAndThen(fails)
    try {
      const all: Recorded[] = []

      let page = 0
      const open = async (slowly = false) => {
        const createDrafts = await loadDrafts()
        const mine = ++page
        const isOpen = () => page === mine
        const {later, answer, answerAll} = createAnswers()
        /** Each look at the device waits twice: before it, and with what it found. */
        const looks: (() => void)[] = []
        const slow = () => new Promise<void>(resolve => (slowly ? looks.push(resolve) : resolve()))
        const pending = new Set<Promise<unknown>>()
        const until = <T,>(work: Promise<T>) => {
          pending.add(work)
          void work.finally(() => pending.delete(work)).catch(() => {})
          return work
        }
        // From here on the page before can't write any more.
        for (const one of all) {
          one.shown = false
          // achat closed just when it was being sent or thrown away, so it may be there again.
          if (one.is === 'asked' || one.forgetting === 'asked') {
            one.is = 'here'
            one.written.clear()
          }
          if (one.is === 'here') one.forgetting = 'no'
          one.safe = new Set(one.written)
        }
        vi.clearAllTimers()
        vi.setSystemTime(page * 1_000_000)
        const real = createDrafts('@me:x')
        const byId = new Map<number, Recorded>()
        let started: {place: string; recorded?: Recorded} | null = null
        const drafts: Drafts = {...real, files: {
          ...real.files,
          newId: () => {
            const id = real.files.newId()
            const recorded: Recorded = {no: all.length, place: started!.place, sound: [], safe: null, written: new Set(), is: 'here', shown: false, forgetting: 'no'}
            all.push(recorded)
            byId.set(id, recorded)
            started!.recorded = recorded
            return id
          },
          all: part => until((async () => {
            await slow()
            const found = await real.files.all(part)
            await slow()
            return found
          })()),
          keep: (part, place, id, value, piece = 0) => until(real.files.keep(part, place, id, value, piece).then(() => void (isOpen() && byId.get(id)?.written.add(piece)))),
          drop: (part, place, id) => {
            const recorded = byId.get(id) ?? shownAs.get(id)
            if (recorded) recorded.forgetting = 'asked'
            return until(real.files.drop(part, place, id).then(() => { if (isOpen() && recorded) recorded.forgetting = 'done' }))
          },
        }}
        const shownAs = new Map<number, Recorded>()

        const send = async (room: string, {file, threadId}: OutgoingAttachment) => {
          const {no, sound} = read(file, await file.arrayBuffer())
          const recorded = all[no]
          expect({is: recorded.is, place: recorded.place}, 'only what somebody sent, and to there').toEqual({is: 'asked', place: placeOf(room, threadId ?? null)})
          if (!recorded.safe) expect(sound).toEqual(recorded.sound)
          try {
            await later(() => {})
            recorded.is = 'sent'
          } catch (error) {
            recorded.is = 'here'
            throw error
          }
        }
        const microphones: {on: boolean; place: string; recorded?: Recorded; give(empty: boolean): void; end(): void}[] = []
        const capture = (): Promise<Capture> => {
          const {name: place} = PLACES.find(one => recorderAt(one).of(one.room).phase === 'asking')!
          return later(() => {
            let [hear, ended, pieces]: [(piece: Blob) => void, () => void, number] = [() => {}, () => {}, 0]
            const chunks: Uint8Array<ArrayBuffer>[] = []
            const microphone = {
              on: true, place, end: () => ended(), recorded: undefined as Recorded | undefined,
              give: (empty: boolean) => {
                const piece = pieces++
                const bytes = Uint8Array.from(empty ? [] : [...(chunks.some(({length}) => length) ? [] : webmHead), ...webmBlock([SOUND, microphone.recorded?.no ?? 255, piece])])
                chunks.push(bytes)
                if (!empty) microphone.recorded?.sound.push(piece)
                hear({arrayBuffer: () => later(() => bytes.buffer).catch(() => bytes.buffer)} as Blob)
              },
            }
            microphones.push(microphone)
            started = microphone
            const off = () => { microphone.on = false }
            const last = () => later(() => microphone.give(false))
            return {
              level: () => 0.5,
              stop: () => { off(); return last().then(() => new Blob(chunks)) },
              cancel: () => { off(); void last().catch(() => {}) },
              onPiece: listener => { hear = listener },
              onEnded: listener => { ended = listener },
            }
          })
        }

        const shared: Microphone = {free: () => null}
        const chat = {attachments: {send}, drafts} as unknown as ChatApi
        const threads = createThreads(chat, () => ({}) as never, {} as never)
        const recorders = new Map<string | null, Recorder>()
        /** Made when its room or thread is first looked at. */
        const recorderAt = ({room, thread}: Place) => {
          const recorder = recorders.get(thread) ?? createRecorder(thread ? threads.in(room, thread) : chat, capture, shared)
          recorders.set(thread, recorder)
          return recorder
        }
        const stateOf = (place: Place): Recording => (recorders.has(place.thread) ? recorderAt(place).of(place.room) : {phase: 'none'})

        const shownAt = async (place: Place) => {
          const state = stateOf(place)
          if (state.phase !== 'review') return null
          const {no, sound} = read(state.recorded.file, await state.recorded.file.arrayBuffer())
          const recorded = all[no]
          expect({is: recorded.is, place: recorded.place}, 'nothing that was sent or thrown away comes back').toEqual({is: 'here', place: place.name})
          recorded.shown = true
          shownAs.set(state.recorded.kept, recorded)
          if (!recorded.safe) expect(sound).toEqual(recorded.sound)
          else {
            expect(sound, 'in order').toEqual(recorded.sound.filter(piece => sound.includes(piece)))
            for (const piece of recorded.safe) if (recorded.sound.includes(piece)) expect(sound).toContain(piece)
            sound.forEach(piece => recorded.written.add(piece))
            if (recorded.sound.some(piece => piece < sound.at(-1)! && !sound.includes(piece))) expect(state.error, 'says that part of it is missing').toBeTruthy()
          }
          return recorded
        }
        const check = async () => {
          const on = microphones.filter(microphone => microphone.on).map(({place}) => place)
          expect(on).toEqual(PLACES.filter(place => stateOf(place).phase === 'recording').map(({name}) => name))
          expect(on.length).toBeLessThanOrEqual(1)
          const shown = await Promise.all(PLACES.map(shownAt))
          for (const recorded of all) if (recorded.shown && recorded.is === 'here') expect(shown).toContain(recorded)
        }
        const act = async ({act, pick, ok}: {act: string; pick: number; ok: boolean}) => {
          if (act === 'answer') answer(pick, ok)
          else if (act === 'look') looks.splice(0).forEach(go => go())
          else if (act === 'wait') for (let i = 0; i < pick; i++) await turn()
          else if (act === 'piece' || act === 'interrupt') {
            vi.advanceTimersByTime(100)
            microphones.filter(microphone => microphone.on).forEach(microphone => (act === 'piece' ? microphone.give(!ok) : microphone.end()))
          } else {
            const possible = PLACES.filter(place => POSSIBLE[act].includes(stateOf(place).phase))
            const place = possible[pick % possible.length]
            if (!place) return
            const recorder = recorderAt(place)
            const recorded = await shownAt(place) ?? all.findLast(one => !one.safe && one.place === place.name)
            if (act === 'send' && recorded) recorded.is = 'asked'
            if (act === 'discard' && recorded && stateOf(place).phase !== 'asking') recorded.is = 'thrown away'
            void recorder[act as 'start' | 'finish' | 'send' | 'discard'](place.room)
          }
          await turn()
          await check()
        }
        const settle = async () => {
          for (let quiet = 0; quiet < 3; quiet = pending.size ? 0 : quiet + 1) {
            looks.splice(0).forEach(go => go())
            await answerAll(turn)
            await turn()
          }
          await check()
        }
        return {act, settle, look: () => PLACES.forEach(recorderAt), stateOf, isEmpty: async () => !(await real.files.all('recording')).length && !real.files.places().size}
      }

      let achat = await open(fails[0])
      for (const each of steps) {
        if (each.act === 'close') achat = await open(each.pick < 6)
        else await achat.act(each)
      }
      await achat.settle()
      // Now everything that's left is looked at. Where two wait, the second shows once achat opens again.
      let left: Recorded[] | undefined
      const found: Recorded[] = []
      for (let more = true; more;) {
        achat = await open()
        left ??= all.filter(({is, safe, sound}) => is === 'here' && safe!.has(0) && sound.some(piece => safe!.has(piece)))
        achat.look()
        await achat.settle()
        const shown = all.filter(one => one.shown)
        more = shown.length > 0
        found.push(...shown)
        for (const place of PLACES) if (achat.stateOf(place).phase === 'review') await achat.act({act: 'discard', pick: 0, ok: true})
        await achat.settle()
      }
      for (const one of left!) expect(found).toContain(one)
      expect(new Set(found).size, 'each once').toBe(found.length)
      expect(await achat.isEmpty(), 'nothing stays behind on the device').toBe(true)
      expect(warn).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  }))
