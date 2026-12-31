import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {OutgoingAttachment} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {emptyStorage, failNowAndThen, LEFT_OVER, loadDrafts, notes, stored, turn, watchFiles} from '@/chat/storage.testing'
import {createThreads} from '@/chat/threads'
import {placeOf} from '@/chat/timeline'
import {createAnswers, createCatcher, fuzz, mostly} from '@/fuzz.testing'
import {readPages, webmBlock, webmHead} from './oggOpus.testing'
import type {Microphone} from './microphone'
import {createRecorder, type Capture, type Recorder, type Recording} from './recorder'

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
}

const read = (file: File, bytes: ArrayBuffer): {no: number; sound: number[]} => {
  expect(file.type).toBe('audio/ogg')
  const packets = readPages(new Uint8Array(bytes)).slice(2).flatMap(page => page.packets)
  expect(new Set(packets.map(([, no]) => no)).size, 'one recording only').toBe(1)
  return {no: packets[0][1], sound: packets.map(([,, piece]) => piece)}
}

const step = fc.record({
  act: fc.oneof({weight: 10, arbitrary: fc.constant('answer' as const)}, {weight: 4, arbitrary: fc.constant('piece' as const)}, {weight: 2, arbitrary: fc.constant('wait' as const)},
    {weight: 7, arbitrary: fc.constantFrom('start', 'start', 'send', 'send', 'finish', 'discard', 'interrupt', 'close', 'look')}),
  pick: fc.nat(11), ok: mostly,
})
/** What the buttons allow, and leaving a room. */
const POSSIBLE: Record<string, readonly Recording['phase'][]> = {
  start: ['none'], finish: ['asking', 'recording'], send: ['recording', 'review'], discard: ['asking', 'recording', 'finishing', 'review'],
}

fuzz('sends a recording, throws it away when asked, or still has it, however often achat closes', 80, fc.asyncProperty(
  fc.array(step, {size: 'max', maxLength: 80}), fc.array(fc.boolean(), {minLength: 1, maxLength: 8}), async (steps, fails) => {
    vi.useFakeTimers({toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date']})
    emptyStorage()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    failNowAndThen(fails)
    try {
      const {expecting, rethrow} = createCatcher()
      const all: Recorded[] = []

      let pages = 0
      const open = async (slowly = false) => {
        const createDrafts = await loadDrafts()
        // From here on the page before can't write any more.
        for (const one of all) {
          one.shown = false
          if (one.is === 'asked') one.is = 'here' // it hadn't gone out
          one.safe = new Set(one.written)
        }
        vi.clearAllTimers()
        vi.setSystemTime(++pages * 1_000_000)
        const byId = new Map<number, Recorded>()
        const device = watchFiles(createDrafts('@me:x'), slowly, {
          kept: (id, piece) => { byId.get(id)?.written.add(piece) },
          dropping: id => {
            const recorded = byId.get(id)
            if (!recorded) return
            expecting(() => expect(['sent', 'thrown away'], 'the device forgets nothing before that').toContain(recorded.is))
          },
        })
        const {drafts} = device
        const {newId} = drafts.files
        let started: {place: string; recorded?: Recorded} | null = null
        drafts.files.newId = () => {
          const recorded: Recorded = {no: all.length, place: started!.place, sound: [], safe: null, written: new Set(), is: 'here', shown: false}
          all.push(recorded)
          started!.recorded = recorded
          const id = newId()
          byId.set(id, recorded)
          return id
        }
        const {later, answer, answerAll} = createAnswers()
        vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = () => later(() => .1).catch(() => 0).then(sound => ({getChannelData: () => Float32Array.of(sound)})) })

        const send = async (room: string, {file, threadId}: OutgoingAttachment) => {
          const {no, sound} = read(file, await file.arrayBuffer())
          const recorded = all[no]
          expecting(() => {
            expect({is: recorded.is, place: recorded.place}, 'only what somebody sent, and to there').toEqual({is: 'asked', place: placeOf(room, threadId ?? null)})
            if (!recorded.safe) expect(sound).toEqual(recorded.sound)
          })
          try {
            await later(() => {})
            recorded.is = 'sent'
          } catch (error) {
            recorded.is = 'here'
            throw error
          }
        }
        const microphones: {on: boolean; place: string; recorded?: Recorded; give(hasSound: boolean): void; end(): void}[] = []
        const capture = (): Promise<Capture> => {
          const {name: place} = PLACES.find(one => recorderAt(one).of(one.room).phase === 'asking')!
          return later(() => {
            let [hear, ended, pieces]: [(piece: Blob) => void, () => void, number] = [() => {}, () => {}, 0]
            const chunks: Uint8Array<ArrayBuffer>[] = []
            const microphone = {
              on: true, place, end: () => ended(), recorded: undefined as Recorded | undefined,
              /** What it starts with is in the first piece, so that one is never empty. */
              give: (hasSound: boolean) => {
                const piece = pieces++
                const sound = hasSound || !piece
                const bytes = Uint8Array.from([...(piece ? [] : webmHead), ...(sound ? webmBlock([SOUND, microphone.recorded?.no ?? 255, piece]) : [])])
                chunks.push(bytes)
                if (sound) microphone.recorded?.sound.push(piece)
                hear({arrayBuffer: () => later(() => bytes.buffer).catch(() => bytes.buffer)} as Blob)
              },
            }
            microphones.push(microphone)
            started = microphone
            const off = () => { microphone.on = false }
            const last = () => later(() => microphone.give(true))
            return {
              level: () => (microphone.recorded?.no ?? 0) % 2 / 2, // every other one is measured afterwards
              stop: () => { off(); return last().then(() => new Blob(chunks)) },
              cancel: () => { off(); void last().catch(() => {}) },
              onPiece: listener => { hear = listener },
              onEnded: listener => { ended = listener },
            }
          })
        }

        const shared: Microphone = {free: () => null}
        const chat = standIn({attachments: {send}, drafts})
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
          byId.set(state.recorded.kept, recorded)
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
          rethrow()
          const on = microphones.filter(microphone => microphone.on).map(({place}) => place)
          expect(on).toEqual(PLACES.filter(place => stateOf(place).phase === 'recording').map(({name}) => name))
          expect(on.length).toBeLessThanOrEqual(1)
          const shown = await Promise.all(PLACES.map(shownAt))
          for (const recorded of all) if (recorded.shown && recorded.is === 'here') expect(shown).toContain(recorded)
        }
        const act = async ({act, pick, ok}: {act: string; pick: number; ok: boolean}) => {
          if (act === 'answer') answer(pick, ok)
          else if (act === 'look') device.look()
          else if (act === 'wait') for (let i = 0; i < pick; i++) await turn()
          else if (act === 'piece' || act === 'interrupt') {
            vi.advanceTimersByTime(100)
            microphones.filter(microphone => microphone.on).forEach(microphone => (act === 'piece' ? microphone.give(ok) : microphone.end()))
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
          for (let quiet = 0; quiet < 3; quiet = device.isBusy() ? 0 : quiet + 1) {
            device.look()
            await answerAll(turn)
            await turn()
          }
          await check()
        }
        return {act, settle, close: device.close, look: () => PLACES.forEach(recorderAt), stateOf, isEmpty: async () => !(await createDrafts('@me:x').files.all('recording')).length && !drafts.files.places().size}
      }

      let achat = await open(fails[0])
      const reopen = async (slowly = false, abruptly = false) => {
        achat.close(abruptly)
        achat = await open(slowly)
      }
      for (const each of steps) {
        if (each.act === 'close') await reopen(each.pick < 6, each.ok)
        else await achat.act(each)
      }
      await achat.settle()
      // Now everything that's left is looked at. Where two wait, the second shows once achat opens again.
      let left: Recorded[] | undefined
      const found: Recorded[] = []
      for (let more = true; more;) {
        await reopen()
        left ??= all.filter(({is, safe}) => is === 'here' && safe!.has(0))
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
      // What couldn't be deleted goes later.
      for (let i = 0; i < 2; i++) {
        await reopen()
        await achat.settle()
      }
      expect([await achat.isEmpty(), await stored(), notes()], 'nothing stays behind on the device').toEqual([true, 0, []])
      expect(warn.mock.calls.filter(([said]) => said !== LEFT_OVER)).toEqual([])
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  }))
