import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {OutgoingAttachment, PlaceIn} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {emptyStorage, failNowAndThen, LEFT_OVER, loadDrafts, notes, stored, turn, watchFiles} from '@/chat/storage.testing'
import {createThreads} from '@/chat/threads'
import {placeOf} from '@/chat/timeline'
import {createAnswers, createCatcher, fuzz, mostly} from '@/fuzz.testing'
import type {Smaller} from './smaller/smaller'
import {createStaging, inDialog, isBeingMade, type Stage, type Staging} from './staging'

// Files that somebody picked, and the words they wrote under them, on a device where achat closes at
// any moment, and is opened again. Each file and each word is sent once, or thrown away by them, or
// it's still there, where they put it.

/** Two rooms, and a thread in one of them, which has files of its own. */
const PLACES = [{room: '!a', thread: null}, {room: '!b', thread: null}, {room: '!a', thread: '$t'}].map(place => ({...place, name: placeOf(place.room, place.thread)}))
type Place = (typeof PLACES)[number]

interface Thing {
  no: number
  place: string
  /** `maybe` is a file whose fate wasn't settled when achat closed. `in the box` are words that moved to the text box. */
  is: 'here' | 'sent' | 'thrown away' | 'maybe' | 'in the box'
  /** achat has closed since. */
  isOld: boolean
}
interface Picked extends Thing {
  /** On the device for sure. */
  isKept: boolean
}

const TOO_BIG = 200_000_000
const typeOf = (no: number) => (no % 3 === 1 ? 'video/mp4' : no % 4 === 2 ? 'image/jpeg' : 'application/pdf')
const pickedFile = ({no}: Picked, isBig: boolean, slow: (bytes: ArrayBuffer) => Promise<ArrayBuffer>) => {
  const file = new File([Uint8Array.of(no)], `${no}`, {type: typeOf(no), lastModified: 1000 + no})
  const bytes = Uint8Array.of(no).buffer
  return Object.defineProperties(file, {arrayBuffer: {value: () => slow(bytes)}, ...(isBig && {size: {value: TOO_BIG}})})
}
const wordsIn = (caption = '') => caption.split(/\s+/).filter(Boolean).map(word => Number(word.slice(1)))
/** The server won't take these. */
const isRefused = (no: number) => no % 7 === 5
const placeIn = (no: number): PlaceIn => (['known', 'none', 'unclear'] as const)[no % 3]

const step = fc.record({
  act: fc.oneof({weight: 8, arbitrary: fc.constant('answer')}, {weight: 5, arbitrary: fc.constantFrom('add', 'send', 'type', 'decide')}, {weight: 5, arbitrary: fc.constantFrom('wait', 'remove', 'clear', 'visit', 'close', 'look', 'size', 'photo size', 'open', 'places', 'another device')}),
  pick: fc.nat(11), ok: mostly,
})
fuzz('sends each file and each word under it once, or still has it, however often achat closes', 80, fc.asyncProperty(
  fc.array(step, {size: 'max', maxLength: 60}), fc.array(fc.boolean(), {minLength: 1, maxLength: 8}), async (steps, fails) => {
    vi.useFakeTimers({toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date']})
    emptyStorage()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    failNowAndThen(fails)
    try {
      const {expecting, rethrow} = createCatcher()
      const files: Picked[] = []
      const words: Thing[] = []
      const here = <T extends Thing>(all: readonly T[], place: Place) => all.filter(one => one.is === 'here' && one.place === place.name)
      let pages = 0
      /** The rooms that are set to keep places. */
      const keeping = new Set(['!b'])
      const setKeeping = (room: string, keep: boolean) => void (keep ? keeping.add(room) : keeping.delete(room))

      const open = async (slowly = false) => {
        const createDrafts = await loadDrafts()
        // From here on the page before can't write any more.
        for (const file of files) {
          file.isOld = true
          // achat closed just when it was being kept.
          if (file.is === 'here' && !file.isKept) file.is = 'maybe'
        }
        words.forEach(word => { word.isOld = true })
        vi.clearAllTimers()
        vi.setSystemTime(++pages * 1_000_000)
        const real = createDrafts('@me:x')
        const byId = new Map<number, Picked>()
        const device = watchFiles(real, slowly, {
          kept: id => { byId.get(id)!.isKept = true },
          dropping: id => {
            const picked = byId.get(id)!
            expecting(() => expect(['sent', 'thrown away'], 'the device forgets nothing before that').toContain(picked.is))
          },
        })
        const {later, answer, answerAll} = createAnswers()
        const located = new Set<File>()
        const refused = new Set<File>()
        const going = new Set<File>()
        /** What was there when somebody pressed Send, and still has to go. */
        const asked = new Map<string, {files: number[]; words: number[]; isLess?: boolean; saysNoPlace: boolean}>()

        const send = async (room: string, {file, caption, threadId, evenWithPlace, withoutPlace}: OutgoingAttachment) => {
          const place = placeOf(room, threadId ?? null)
          const expected = asked.get(place)!
          const picked = files[Number(file.name)]
          expecting(() => {
            expect({no: picked.no, is: picked.is, place: picked.place}, 'in the order shown, to where they were put').toEqual({no: expected.files[0], is: 'here', place})
            expect([file.type, file.lastModified]).toEqual([typeOf(picked.no), 1000 + picked.no])
            const stage = stagings.get(threadId ?? null)!.of(room)
            expect(stage.items.filter(isBeingMade).map(({file}) => file.name), 'the smaller one is still being made').not.toContain(file.name)
            if (madeFor.has(file)) expect(madeFor.get(file), 'the size that was chosen last').toBe(stage.size)
            if (photosOf.has(picked.no)) expect(photosOf.get(picked.no)![stage.photoSize], 'the size of a photo that was chosen last').toBe(file)
            if (expected.saysNoPlace) expect(withoutPlace, 'as the dialog said when Send was pressed').toBe(true)
            expect(withoutPlace, 'as the dialog says now').toBe(stage.keepsPlaces === false)
            if (located.has(file) && placeIn(picked.no) === 'unclear' && withoutPlace) expect(evenWithPlace, 'nobody was asked').toBe(true)
            expect(going.has(file), 'it’s on its way already').toBe(false)
            expect(refused.has(file), 'the server won’t take it').toBe(false)
            const said = wordsIn(caption)
            // Others can have been added since a video that they were written for was sent for the first time.
            if (said.length) expect(said, 'all words under one').toEqual(expected.words)
            else if (expected.files.length === 1 && !expected.isLess) expect(expected.words, 'the words under one of them').toEqual([])
            if (said.length) expected.words = []
          })
          if (placeIn(picked.no) === 'unclear' && !withoutPlace && !keeping.has(room) && !evenWithPlace) throw new Error('It may say where it was taken') // turned off at the last moment
          going.add(file)
          await later(() => {}).finally(() => going.delete(file))
          expected.files.shift()
          picked.is = 'sent'
          wordsIn(caption).forEach(no => { words[no].is = 'sent' })
        }
        /** The smaller videos. */
        const madeFor = new Map<File, string>()
        /** What there is of each photo, by its number. */
        const photosOf = new Map<number, Record<Stage['photoSize'], File>>()
        const isMade = (file: File) => madeFor.has(file) || (photosOf.get(Number(file.name))?.original ?? file) !== file
        /** One is made at a time, also after nobody wants it any more. */
        let photosBefore: Promise<unknown> = Promise.resolve()
        /** As photos are, even if nobody wants to know any more. */
        const isReadToTheEnd = ({name}: File) => Number(name) % 2 === 0
        const stopped = (signal: AbortSignal) => new Promise<never>((_, reject) => { signal.addEventListener('abort', () => reject(new Error('stopped'))) })
        const chat = standIn({drafts: device.drafts, attachments: {send, refusal: (file: File) => later(() => {
          if (!isRefused(Number(file.name)) || isMade(file)) return null
          refused.add(file)
          return 'too large'
        }).catch(() => null), limit: () => later(() => 100_000_000).catch(() => null), smallerPhotos: (file: File, signal: AbortSignal, onWork: (isAtWork: boolean) => void) => {
          const making = photosBefore.then(() => {
            signal.throwIfAborted()
            onWork(true)
            return later(() => {
              const [high, small] = ['high', 'small'].map(() => new File([], file.name, {type: file.type, lastModified: file.lastModified}))
              if (!signal.aborted) photosOf.set(Number(file.name), {high, small, original: file}) // or the next try can still fail
              return {high, small}
            }).catch(() => null).finally(() => onWork(false))
          })
          photosBefore = making.catch(() => {})
          return Promise.race([stopped(signal), making])
        }, location: {isKept: (room: string) => {
          const keeps = keeping.has(room)
          return later(() => keeps)
        }, keep: async (room: string, keep: boolean) => setKeeping(room, keep), look: (file: File, signal: AbortSignal) => {
          const looking = later(() => {
            if (!signal.aborted) located.add(file)
            return placeIn(Number(file.name))
          })
          return isReadToTheEnd(file) ? looking : Promise.race([stopped(signal), looking])
        }}}})
        const smaller: Smaller = {
          takes: ({type}) => type.startsWith('video/'),
          look: () => later(() => ({width: 1920, height: 1080, picturesPerSecond: 30, seconds: 20, size: 40_000_000, soundBitsPerSecond: 0, saysPlace: false})).catch(() => null),
          make: (file, {height}, _, signal, onProgress) => {
            onProgress(0)
            return Promise.race([stopped(signal), later(() => {
              onProgress(1)
              const made = new File([], file.name, {type: file.type, lastModified: file.lastModified})
              madeFor.set(made, `${height}`)
              return made
            })])
          },
        }
        const threads = createThreads(chat, () => ({}) as never, {} as never)
        const stagings = new Map<string | null, Staging>()
        /** Made when its room or thread is first looked at. */
        const stagingAt = ({room, thread}: Place) => {
          const staging = stagings.get(thread) ?? createStaging(thread ? threads.in(room, thread) : chat, smaller)
          stagings.set(thread, staging)
          return staging
        }
        const stageAt = (place: Place): Stage | undefined => stagings.get(place.thread)?.of(place.room)

        const check = (isSettled = false) => {
          rethrow()
          expect(unsafe, 'a file that was shared is on the device before its other copy goes').toEqual([])
          for (const place of PLACES) {
            const stage = stageAt(place)
            if (!stage) continue
            const shown = stage.items.map(({file}) => Number(file.name))
            for (const {id, file} of stage.items) {
              const picked = files[Number(file.name)]
              byId.set(id, picked)
              if (picked.is === 'maybe') Object.assign(picked, {is: 'here', isKept: true})
            }
            expect(new Set(shown).size, 'each once').toBe(shown.length)
            const [itsFiles, itsWords] = [here(files, place), here(words, place)]
            const isThere = ({isOld}: Thing) => isSettled || !isOld
            expect(shown).toEqual(expect.arrayContaining(itsFiles.filter(isThere).map(({no}) => no)))
            expect(itsFiles.map(({no}) => no), 'nothing that was sent or taken out').toEqual(expect.arrayContaining(shown))
            const caption = wordsIn(stage.caption)
            expect(new Set(caption).size, 'each word once').toBe(caption.length)
            expect(caption).toEqual(expect.arrayContaining(itsWords.filter(isThere).map(({no}) => no)))
            expect(itsWords.map(({no}) => no), 'no words that were sent or thrown away').toEqual(expect.arrayContaining(caption))
            if (isSettled) for (const item of stage.items) {
              const looked = item.photo ? [item.file, ...Object.values(item.photo)] : [item.video?.smaller ?? item.file]
              if (isReadToTheEnd(item.file)) expect(['none', placeIn(Number(item.file.name))]).toContain(item.place)
              else expect(item.place).toBe(looked.some(file => located.has(file)) ? placeIn(Number(item.file.name)) : 'none')
              expect(isBeingMade(item)).toBe(false)
              if (item.video?.smaller || (item.photo && stage.photoSize !== 'original')) expect(item.refused, 'about the original').toBeNull()
            }
            if (isSettled) expect([stage.sending, stage.checking, stage.items.every(({isChecked}) => isChecked)]).toEqual([false, false, true])
          }
        }
        const act = async ({act, pick, ok}: {act: string; pick: number; ok: boolean}) => {
          const said = PLACES.map(place => [place, stageAt(place)?.keepsPlaces] as const)
          if (act === 'answer') answer(pick, ok)
          else if (act === 'look') device.look()
          else if (act === 'wait') for (let i = 0; i < pick; i++) await turn()
          else {
            const possible = PLACES.filter(place => {
              const stage = stageAt(place)
              if (act === 'add') return true
              if (act === 'visit') return !stage || (!stage.items.length && stage.caption)
              if (act === 'another device') return true
              if (act.endsWith('size') || act === 'open') return stage?.items.length
              if (act === 'remove' || act === 'clear') return stage?.items.length && (!stage.sending || stage.checking)
              return stage?.items.length && !stage.sending
            })
            const place = possible[pick % possible.length]
            if (!place) return
            const [staging, {room}] = [stagingAt(place), place]
            const newWord = () => {
              const word: Thing = {no: words.length, place: place.name, is: 'here', isOld: false}
              words.push(word)
              return `w${word.no}`
            }
            const {items, caption} = staging.of(room)
            if (act === 'add') {
              const added = Array.from({length: 1 + (pick >> 3)}, () => {
                const picked: Picked = {no: files.length, place: place.name, is: 'here', isOld: false, isKept: false}
                files.push(picked)
                return picked
              })
              const before = new Set(items.map(({id}) => id))
              const adding = staging.add(room, added.map(picked => pickedFile(picked, !ok, bytes => later(() => bytes).catch(() => bytes))), pick % 2 ? {body: newWord()} : undefined)
              staging.of(room).items.filter(({id}) => !before.has(id)).forEach(({id, file}) => byId.set(id, files[Number(file.name)]))
              // For something shared by another app, this is when its only other copy goes.
              const [page] = [pages]
              void adding.then(() => {
                if (page !== pages) return
                for (const picked of added) if (picked.is === 'here' && !picked.isKept) unsafe.push(picked.no)
              })
            } else if (act === 'decide') staging.setEvenWithPlace(room, pick % 4 > 0)
            else if (act === 'open') staging.askPlaces(room)
            else if (act === 'places') void staging.setKeepsPlaces(room, pick % 2 > 0)
            else if (act === 'another device') setKeeping(room, pick % 2 > 0)
            else if (act === 'size') staging.setSize(room, (['1080', '720', 'original'] as const)[pick % 3])
            else if (act === 'photo size') staging.setPhotoSize(room, (['high', 'small', 'original'] as const)[pick % 3])
            else if (act === 'type') staging.setCaption(room, `${caption} ${newWord()}`)
            else if (act === 'send') {
              asked.set(place.name, {files: items.map(({file}) => Number(file.name)), words: wordsIn(caption), saysNoPlace: staging.of(room).keepsPlaces === false})
              void staging.send(room)
            } else if (act === 'visit') {
              wordsIn(caption).forEach(no => { words[no].is = 'in the box' })
              staging.setCaption(room, '')
            } else {
              const shown = inDialog(staging.of(room))
              const taken = act === 'clear' ? shown : [items[pick % items.length]]
              taken.forEach(({file}) => { files[Number(file.name)].is = 'thrown away' })
              const expected = asked.get(place.name)
              if (expected) Object.assign(expected, {files: expected.files.filter(no => files[no].is === 'here'), isLess: true})
              // The words stay, for the text box.
              if (act === 'clear') staging.clear(room)
              else staging.remove(room, taken[0].id)
            }
          }
          await turn()
          if (act !== 'places') for (const [place, before] of said) if (before === false) expect(stageAt(place)?.keepsPlaces, 'a no turns to yes only by a choice').not.toBe(true)
          check()
        }
        const unsafe: number[] = []
        const settle = async () => {
          for (let quiet = 0; quiet < 3; quiet = device.isBusy() ? 0 : quiet + 1) {
            device.look()
            await answerAll(turn)
            await turn()
          }
          check(true)
        }
        return {act, settle, close: device.close, stageAt, look: () => PLACES.forEach(stagingAt), isEmpty: async () => !(await createDrafts('@me:x').files.all('files')).length && !real.saved('caption').size && !real.saved('caption-mentions').size && !real.saved('video-tries').size && !real.saved('files-answer').size}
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
      await reopen()
      achat.look()
      await achat.settle()
      for (const place of PLACES) if (achat.stageAt(place)!.items.length) await achat.act({act: 'clear', pick: 0, ok: true})
      for (const place of PLACES) if (achat.stageAt(place)!.caption) await achat.act({act: 'visit', pick: 0, ok: true})
      await achat.settle()
      // What couldn't be deleted goes later.
      for (let i = 0; i < 2; i++) {
        await reopen()
        await achat.settle()
      }
      expect([await achat.isEmpty(), await stored(), notes()], 'nothing stays behind on the device').toEqual([true, 0, []])
      expect(warn.mock.calls.filter(([said]) => said !== LEFT_OVER && said !== 'A video goes as it is')).toEqual([])
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  }))
