import {expect, it, vi} from 'vitest'
import {EngineError, type Engine} from '@/engine/engine'
import type {TimelineItemContentView} from '@/engine/generated/protocol'
import type {Message} from './api'
import {createAttachments, fetchFile, toAttachment, waitForFile} from './attachments'
import type {ChatCore} from './core'
import {fitInside, measure, UNMEASURED} from './measure'
import {heic, jpeg, uint32, unclearHeic} from './photos.testing'
import {hasLocation} from './placeInFile'

vi.mock('./measure', {spy: true})

const read = (content: object) => toAttachment(content as TimelineItemContentView)

it('describes files and nothing else', () => {
  expect(read({kind: 'message', body: 'hi'})).toBeNull()
  expect(read({kind: 'image', filename: 'a.png', width: 40, height: 30})).toMatchObject({filename: 'a.png', width: 40, height: 30, voice: false, waveform: []})
  expect(read({kind: 'audio', filename: 'v.ogg', voice: true, duration_ms: 4200, waveform: [0, 0.5, 1]})).toMatchObject({voice: true, durationMs: 4200, waveform: [0, 0.5, 1]})
  expect(read({kind: 'sticker', body: 'wave'})?.filename).toBe('wave')
})

it('doesn’t take the sender’s word for what makes no sense', () => {
  expect(read({kind: 'image', filename: 'a.png', width: 0, height: 30})).toMatchObject({width: null, height: null})
  expect(read({kind: 'image', filename: 'a.png', width: 1e12, height: 30})).toMatchObject({width: null, height: null})
  expect(read({kind: 'image', filename: 'a.png', blurhash: 'nonsense'})?.blurhash).toBeNull()
  expect(read({kind: 'audio', filename: 'v', duration_ms: -5, waveform: [-1, 7, 'x', NaN, 0.5]})).toMatchObject({durationMs: null, waveform: [0, 1, 0, 0, 0.5]})
  expect(read({kind: 'audio', filename: 'v', waveform: Array(5000).fill(1)})?.waveform.length).toBe(1024)
})

it('says whether its sender hid it, and why', () => {
  const spoiler = (given: unknown) => read({kind: 'image', filename: 'a.png', spoiler: given})?.spoiler
  expect(spoiler('the end of the film')).toBe('the end of the film')
  expect(spoiler(''), 'without a reason').toBe('')
  expect(spoiler(' \n ')).toBe('')
  expect(spoiler(null)).toBeNull()
  expect(read({kind: 'sticker', body: 'wave'})?.spoiler).toBeNull()
})

const file = (size: number, type = 'application/zip') => Object.defineProperty(new File(['x'], 'big.zip', {type}), 'size', {value: size})
const setUp = (over: {upload_size?: number | null; setting?: unknown; members?: (about: {memberships: string[]}) => Promise<{user_id: string}[]>; encrypted?: boolean} = {}) => {
  const engine = {
    media: vi.fn(async () => new Uint8Array(1)), sendAttachment: vi.fn(async () => {}),
    rpc: {members: {list: over.members ?? (async () => [])}, room_state: {accountData: async () => over.setting ?? null, setAccountData: async () => null}, messages: {mediaConfig: async () => ({upload_size: over.upload_size ?? null})}},
  }
  const core = {engine: engine as unknown as Engine, userId: '@me:x', changed: () => {}, rooms: () => [{room_id: '!r', encrypted: over.encrypted ?? true}]} as unknown as ChatCore
  const takeBack = vi.fn()
  const handingOver = vi.fn<NonNullable<Parameters<typeof createAttachments>[1]>>(() => takeBack)
  const loaded = {note: vi.fn(), forReminder: async () => null}
  return {engine, takeBack, handingOver, loaded, attachments: createAttachments(core, handingOver, loaded)}
}

it.each<[string, number, (about: {memberships: string[]}) => Promise<{user_id: string}[]>, boolean, boolean?]>([
  ['a large one, with everybody on this server', 1e6, async () => [{user_id: '@me:x'}, {user_id: '@bea:x'}], true],
  ['a small one', 1e6 - 1, async () => [{user_id: '@me:x'}], false],
  ['somebody on another server, such as a bridge', 1e6, async () => [{user_id: '@me:x'}, {user_id: '@bea:x'}, {user_id: '@fay:bridge.x'}], false],
  ['somebody on another server who’s only invited yet', 1e6, async ({memberships}) => [{user_id: '@me:x'}, ...memberships.includes('invite') ? [{user_id: '@fay:other.x'}] : []], false],
  ['a chat that isn’t encrypted', 1e6, async () => [{user_id: '@me:x'}], false, false],
  ['nobody knows who’s there', 1e6, async () => [], false],
  ['that can’t be found out', 1e6, async () => { throw new Error('No connection') }, false],
])('lets the message go out before its file only if nobody has to get that from here: %s', async (_, size, members, may, encrypted = true) => {
  const {engine, attachments} = setUp({members, encrypted})
  await attachments.send('!r', {file: file(size)})
  expect((engine.sendAttachment.mock.calls as unknown as unknown[][])[0][3]).toBe(may)
})

it.each([[true, true], [undefined, false]])('says whether it’s hidden, if that’s asked for (%s)', async (spoiler, is) => {
  const {engine, attachments} = setUp()
  await attachments.send('!r', {file: file(10), spoiler})
  expect((engine.sendAttachment.mock.calls as unknown as {spoiler: boolean}[][])[0][0].spoiler).toBe(is)
})

it('waits only a moment to learn who’s there', async () => {
  vi.useFakeTimers()
  const {engine, attachments} = setUp({members: () => new Promise(() => {})})
  const sending = attachments.send('!r', {file: file(1e6)})
  await vi.advanceTimersByTimeAsync(3000)
  await sending
  vi.useRealTimers()
  expect((engine.sendAttachment.mock.calls as unknown as unknown[][])[0][3]).toBe(false)
})

it('refuses a file the server won’t take before reading it', async () => {
  const {attachments, engine} = setUp({upload_size: 5_000_000})
  await expect(attachments.send('!r:x', {file: file(5_000_001)})).rejects.toThrow('big.zip is too large. This server takes up to 5 MB.')
  expect(engine.sendAttachment).not.toHaveBeenCalled()
  await attachments.send('!r:x', {file: file(5_000_000)})
  expect(engine.sendAttachment).toHaveBeenCalled()
})

it('takes back what it said of a file that the engine didn’t take', async () => {
  const {attachments, engine, takeBack} = setUp()
  await attachments.send('!r:x', {file: file(1)})
  expect(takeBack).not.toHaveBeenCalled()
  engine.sendAttachment.mockRejectedValueOnce(new Error('no room left'))
  await expect(attachments.send('!r:x', {file: file(1)})).rejects.toThrow('no room left')
  expect(takeBack).toHaveBeenCalledOnce()
})

it('says how large the picture of a film is, which goes out first and can be what keeps failing', async () => {
  const {attachments, handingOver} = setUp()
  vi.mocked(measure).mockResolvedValueOnce({...UNMEASURED, thumbnail: {file: new Blob(['a picture']), width: 32, height: 24}})
  const [film, other] = [file(5_000_000), file(1)]
  await attachments.send('!r:x', {file: film})
  await attachments.send('!r:x', {file: other})
  expect(handingOver.mock.calls).toEqual([['!r:x', film, 9, expect.any(Number)], ['!r:x', other, null, expect.any(Number)]])
})

it('hides a file from others until they tap it, if that’s wanted', async () => {
  const {attachments, engine} = setUp()
  await attachments.send('!r:x', {file: file(1), spoiler: true})
  await attachments.send('!r:x', {file: file(1)})
  expect((engine.sendAttachment.mock.calls as unknown as [{spoiler: boolean}][]).map(([{spoiler}]) => spoiler)).toEqual([true, false])
})

/** Counts how much is read of a file in all. */
const watched = (file: File) => {
  const seen = {bytes: 0}
  const {slice} = file
  const count = (blob: Blob) => {
    const {arrayBuffer} = blob
    return Object.assign(blob, {arrayBuffer: () => {
      seen.bytes += blob.size
      return arrayBuffer.call(blob)
    }})
  }
  file.slice = (...range) => count(slice.apply(file, range))
  return {file: count(file) as File, seen}
}

it('says whether a file is too large without reading it, also when it would have to be looked through', async () => {
  const {attachments} = setUp({upload_size: 5_000_000})
  const {file: video, seen} = watched(new File([new Uint8Array(5_000_001)], 'a.mp4', {type: 'video/mp4'}))
  expect(await attachments.limit()).toBe(5_000_000)
  expect(await attachments.refusal(video)).toBe('a.mp4 is too large. This server takes up to 5 MB.')
  await expect(attachments.send('!r:x', {file: video})).rejects.toThrow('a.mp4 is too large')
  expect(seen.bytes).toBe(0)
  expect(await attachments.refusal(file(5_000_000))).toBeNull()
  // It gets smaller on the way.
  expect(await attachments.refusal(file(5_000_001, 'image/heic'))).toBeNull()
  expect(await setUp().attachments.refusal(file(5_000_001)), 'when the server doesn’t say').toBeNull()
})

it('asks for the limit again when the engine couldn’t find it out in time', async () => {
  const over: {upload_size: number | null} = {upload_size: null}
  const {attachments} = setUp(over)
  expect(await attachments.refusal(file(5_000_001))).toBeNull()
  over.upload_size = 5_000_000
  expect(await attachments.refusal(file(5_000_001))).toBe('big.zip is too large. This server takes up to 5 MB.')
})

it('asks for the limit once for each sending when nobody answers, and again for the next', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {attachments, engine} = setUp()
  const mediaConfig = vi.spyOn(engine.rpc.messages, 'mediaConfig').mockRejectedValue(new Error('offline'))
  for (const times of [1, 2]) {
    await attachments.send('!r:x', {file: new File([jpeg], 'a.jpg', {type: 'image/jpeg'})}) // its place is taken out, so there are two sizes to check
    expect(engine.sendAttachment).toHaveBeenCalledTimes(times)
    expect(mediaConfig).toHaveBeenCalledTimes(times)
  }
})

it('looks through a file once, when it’s picked, and goes by the newest choice about places when it’s sent', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const movie = () => watched(new File([uint32(16), 'ftypisom\0\0\0\0', uint32(26), 'free+48.8582+002.2945/'], 'a.mp4', {type: 'application/x-any'}))
  const over: {setting?: unknown} = {}
  const {attachments, engine} = setUp(over)
  const {file: video, seen} = movie()
  expect(await attachments.location.look(video)).toBe('known')
  const {bytes} = seen
  expect(bytes).toBeGreaterThan(0)
  const sent = () => (engine.sendAttachment.mock.calls as unknown as [object, File][]).at(-1)![1]
  await attachments.send('!r:x', {file: video})
  expect(seen.bytes, 'nothing is read again').toBe(bytes)
  expect(await sent().text()).not.toContain('48.8582')
  over.setting = {keep: true}
  await attachments.send('!r:x', {file: video})
  expect(sent()).toBe(video)
  over.setting = {keep: false}
  await attachments.send('!r:x', {file: video})
  expect(await sent().text()).not.toContain('48.8582')
  const {file: another, seen: seenThere} = movie()
  await attachments.send('!r:x', {file: another})
  expect(seenThere.bytes, 'another file with the same name is looked through').toBeGreaterThan(0)
})

it('sends a photo without its place, unless the room keeps places', async () => {
  const photo = new File([jpeg], 'a.jpg', {type: 'image/jpeg'})
  const sent = async (setting?: unknown) => {
    const {attachments, engine} = setUp({setting})
    vi.spyOn(console, 'warn').mockImplementation(() => {}) // there's no canvas here to measure it with
    await attachments.send('!r:x', {file: photo})
    return hasLocation((engine.sendAttachment.mock.calls as unknown as [object, File][])[0][1])
  }
  expect(await sent()).toBe(false)
  expect(await sent({keep: true})).toBe(true)
})

it('never sends a file that may say where it was taken without a word, unless the room keeps places', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const drawing = new File(['8BPS'], 'poster.psd')
  const {attachments, engine} = setUp()
  await expect(attachments.send('!r:x', {file: drawing})).rejects.toThrow('poster.psd may say where it was taken')
  expect(engine.sendAttachment).not.toHaveBeenCalled()
  await attachments.send('!r:x', {file: drawing, evenWithPlace: true})
  expect(engine.sendAttachment).toHaveBeenCalledTimes(1)
  const keeping = setUp({setting: {keep: true}})
  await keeping.attachments.send('!r:x', {file: drawing})
  expect(keeping.engine.sendAttachment).toHaveBeenCalledTimes(1)
})

it('takes the place out also where the room keeps places, if that’s what somebody was told', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {attachments, engine} = setUp({setting: {keep: true}})
  await attachments.send('!r:x', {file: new File([jpeg], 'a.jpg', {type: 'image/jpeg'}), withoutPlace: true})
  expect(await hasLocation((engine.sendAttachment.mock.calls as unknown as [object, File][])[0][1])).toBe(false)
  const drawing = new File(['8BPS'], 'poster.psd')
  await expect(attachments.send('!r:x', {file: drawing, withoutPlace: true})).rejects.toThrow('poster.psd may say where it was taken')
  await attachments.send('!r:x', {file: drawing, withoutPlace: true, evenWithPlace: true})
  expect(engine.sendAttachment).toHaveBeenCalledTimes(2)
})

it('sends a HEIC photo as a JPEG where that works, whatever it says about its place', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const sent = async (bytes: Uint8Array<ArrayBuffer>, setting?: unknown) => {
    const {attachments, engine} = setUp({setting})
    await attachments.send('!r:x', {file: new File([bytes], 'a.heic', {type: 'image/heic'})})
    return (engine.sendAttachment.mock.calls as unknown as [object, File][])[0][1]
  }
  // Nothing here can read HEIC, so it goes as it is.
  expect(await hasLocation(await sent(heic))).toBe(false)
  expect(await hasLocation(await sent(heic, {keep: true}))).toBe(true)
  await expect(sent(unclearHeic)).rejects.toThrow('a.heic may say where it was taken')
  expect((await sent(unclearHeic, {keep: true})).name).toBe('a.heic')
  vi.stubGlobal('createImageBitmap', async () => ({width: 4, height: 3, close: () => {}}))
  vi.stubGlobal('document', {createElement: () => ({
    getContext: () => ({fillRect: () => {}, drawImage: () => {}, getImageData: () => ({data: new Uint8ClampedArray(4)})}), toBlob: (done: (blob: Blob) => void) => done(new Blob([Uint8Array.of(0xff, 0xd8, 0xff, 0xd9)])),
  })})
  expect((await sent(unclearHeic)).name).toBe('a.jpg')
  expect(await hasLocation(await sent(heic))).toBe(false)
  const keeping = await sent(heic, {keep: true})
  expect([keeping.name, await hasLocation(keeping)]).toEqual(['a.jpg', true])
  const small = setUp({setting: {keep: true}, upload_size: 100})
  await expect(small.attachments.send('!r:x', {file: new File([heic], 'a.heic', {type: 'image/heic'})}), 'the place makes it too large').rejects.toThrow('a.jpg is too large')
  const setting = {keep: true}
  vi.stubGlobal('createImageBitmap', async () => {
    setting.keep = false
    return {width: 4, height: 3, close: () => {}}
  })
  expect(await hasLocation(await sent(heic, setting)), 'turned off meanwhile, on another device').toBe(false)
  vi.unstubAllGlobals()
})

it('marks a recording as a voice message', async () => {
  const {attachments, engine} = setUp()
  await attachments.send('!r:x', {file: file(10, 'audio/ogg'), voice: {durationMs: 1234.5, waveform: [0, 1]}})
  expect(engine.sendAttachment).toHaveBeenCalledWith(expect.objectContaining({
    mime: 'audio/ogg', info: expect.objectContaining({voice: true, waveform: [0, 1], duration_ms: 1235}),
  }), expect.anything(), null, false)
})

it('formats what’s written with a file', async () => {
  const {attachments, engine} = setUp()
  await attachments.send('!r:x', {file: file(10), caption: '**look** @Bob', mentions: [{userId: '@bob:x', text: '@Bob'}]})
  await attachments.send('!r:x', {file: file(10), caption: 'look @room'})
  const sent = (engine.sendAttachment.mock.calls as unknown as [object][]).map(([request]) => request)
  expect(sent).toMatchObject([{caption: '**look** @Bob', formatted_caption: expect.stringContaining('<strong>look</strong> <a href='), mentions: ['@bob:x'], mentions_room: false}, {caption: 'look @room', formatted_caption: null, mentions: [], mentions_room: true}])
})

it('answers a message with a file, but not one that hasn’t been sent', async () => {
  const {attachments, engine} = setUp()
  await attachments.send('!r:x', {file: file(10), replyTo: {eventId: '$asked'} as Message})
  expect(engine.sendAttachment).toHaveBeenCalledWith(expect.objectContaining({in_reply_to: '$asked'}), expect.anything(), null, false)
  await expect(attachments.send('!r:x', {file: file(10), replyTo: {eventId: null} as Message})).rejects.toThrow('hasn’t been sent')
})

it('previews with the sender’s thumbnail, and falls back to the file for pictures only', async () => {
  const preview = async (kind: string, content: object) => {
    const {engine, attachments} = setUp()
    const blob = await attachments.preview({kind, content, attachment: toAttachment({kind: kind.slice(2), filename: 'a', ...content} as TimelineItemContentView)} as Message)
    return [blob?.type ?? null, ...engine.media.mock.calls.flat().filter(Boolean)]
  }
  expect(await preview('m.image', {source: 'full', thumbnail: 'small', mime: 'image/png'})).toEqual(['image/jpeg', 'small'])
  expect(await preview('m.image', {source: 'full', mime: 'image/png'})).toEqual(['image/png', 'full', 960])
  expect(await preview('m.image', {source: 'full', mime: 'image/png', size: 600_000})).toEqual(['image/png', 'full', 960])
  expect(await preview('m.image', {source: 'full', mime: 'image/png', size: 400_000}), 'whole, because it’s small enough').toEqual(['image/png', 'full'])
  expect(await preview('m.image', {source: 'full', thumbnail: 'small', mime: 'image/gif'})).toEqual(['image/gif', 'full'])
  expect(await preview('m.video', {source: 'full', mime: 'video/mp4'})).toEqual([null])
})

it('notes what it has loaded for a message, for a reminder about it', async () => {
  const {attachments, loaded} = setUp()
  const photo = {kind: 'm.image', content: {source: 'mxc://x/full'}, attachment: null} as unknown as Message
  const shown = [await attachments.preview(photo), await attachments.tiny(photo)]
  expect(shown.every(Boolean)).toBe(true)
  expect(loaded.note.mock.calls).toEqual(shown.map(picture => [photo, picture]))
})

it('fetches something small for a tiny picture, or nothing', async () => {
  const tiny = async (kind: string, content: object) => {
    const {engine, attachments} = setUp()
    const blob = await attachments.tiny({kind, content, attachment: toAttachment({kind: kind.slice(2), filename: 'a', ...content} as TimelineItemContentView)} as Message)
    return [blob?.type ?? null, ...engine.media.mock.calls.flat()]
  }
  const [encrypted, itsSmall] = ['{"file":{"url":"mxc://x/full"}}', '{"file":{"url":"mxc://x/small"}}']
  expect(await tiny('m.image', {source: encrypted, thumbnail: itsSmall, size: 9e6}), 'as the chat asks for it, so that it’s there already').toEqual(['image/jpeg', itsSmall])
  expect(await tiny('m.video', {source: encrypted, thumbnail: itsSmall, mime: 'video/mp4'})).toEqual(['image/jpeg', itsSmall])
  expect(await tiny('m.image', {source: encrypted, size: 400_000, mime: 'image/png'})).toEqual(['image/png', encrypted, 0])
  expect(await tiny('m.image', {source: encrypted, size: 600_000, mime: 'image/png'}), 'only the whole file would do').toEqual([null])
  expect(await tiny('m.image', {source: encrypted, mime: 'image/png'}), 'nobody knows how large').toEqual([null])
  expect(await tiny('m.sticker', {source: encrypted, mime: 'image/png'})).toEqual(['image/png', encrypted, 0])
  expect(await tiny('m.image', {source: 'mxc://x/full', size: 9e6, mime: 'image/png'}), 'the server makes it smaller').toEqual(['image/png', 'mxc://x/full', 128])
  expect(await tiny('m.image', {source: 'mxc://x/full', thumbnail: 'mxc://x/small', size: 9e6})).toEqual(['image/jpeg', 'mxc://x/small'])
  expect(await tiny('m.image', {source: 'mxc://x/full', size: 400_000, mime: 'image/avif'}), 'the server can’t make every kind smaller').toEqual(['image/avif', 'mxc://x/full', 0])
  expect(await tiny('m.video', {source: 'mxc://x/full', mime: 'video/mp4'})).toEqual([null])
})

it('fits a picture inside a square without enlarging or losing it', () => {
  expect(fitInside(4000, 3000, 800)).toEqual({width: 800, height: 600})
  expect(fitInside(20, 10, 800)).toEqual({width: 20, height: 10})
  expect(fitInside(10_000, 3, 800)).toEqual({width: 800, height: 1})
})

it('never gives a file a type that could run script here, whatever the sender calls it', async () => {
  for (const mime of ['text/html', 'image/svg+xml', 'application/xhtml+xml']) {
    const {engine, attachments} = setUp()
    const message = {kind: 'm.image', content: {source: 'full', mime}, attachment: toAttachment({kind: 'image', filename: 'a', mime} as TimelineItemContentView)} as unknown as Message
    expect((await fetchFile(engine as unknown as Engine, message)).type).toBe('application/octet-stream')
    expect((await attachments.preview(message))?.type).toBe('application/octet-stream')
  }
})

it('waits for a file that’s still on its way, and says so, but not for one that’s gone', async () => {
  vi.useFakeTimers()
  const notYet = () => new EngineError('media', JSON.stringify({code: 'not_yet_there'}))
  const media = vi.fn<Engine['media']>().mockRejectedValueOnce(notYet()).mockRejectedValueOnce(notYet()).mockResolvedValueOnce(new Uint8Array([1]))
  const film = {content: {source: 'mxc://x/film'}, attachment: {mime: 'video/mp4'}} as unknown as Message
  const onNotYet = vi.fn()
  const waiting = waitForFile({media} as unknown as Engine, film, onNotYet)
  await vi.advanceTimersByTimeAsync(2000)
  expect((await waiting).size).toBe(1)
  expect(onNotYet).toHaveBeenCalledTimes(2)
  media.mockImplementation(async () => { throw notYet() })
  const never = expect(waitForFile({media} as unknown as Engine, film)).rejects.toThrow('may have to open their app again')
  await vi.advanceTimersByTimeAsync(60_000)
  await never
  media.mockReset().mockRejectedValueOnce(notYet()).mockResolvedValueOnce(new Uint8Array([1]))
  const photo = {...film, kind: 'm.image', attachment: {mime: 'image/heic', animated: false}} as unknown as Message
  const preview = createAttachments({engine: {media, rpc: {room_state: {}}}} as unknown as ChatCore).preview(photo)
  await vi.advanceTimersByTimeAsync(1000)
  expect((await preview)?.size, 'a photo that came without a small one').toBe(1)
  expect(media.mock.calls).toEqual([['mxc://x/film', 960], ['mxc://x/film', 960]])
  media.mockReset().mockRejectedValue(new Error('Gone'))
  await expect(waitForFile({media} as unknown as Engine, film)).rejects.toThrow('Gone')
  expect(media).toHaveBeenCalledTimes(1)
  vi.useRealTimers()
})
