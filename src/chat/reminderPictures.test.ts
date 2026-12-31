import {afterEach, expect, it, vi} from 'vitest'
import type {FileOf} from './api'
import {createLoadedPictures, parseReminderPicture} from './reminderPictures'
import {jpeg} from './reminderPictures.testing'

const photo = (over: object = {}) => ({kind: 'm.image', attachment: {spoiler: null}, content: {source: 'mxc://x/lake'}, ...over}) as unknown as FileOf
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('takes from the list only a JPEG as small as achat makes it, and never an address', () => {
  const kept = {kind: 'm.image', jpeg: jpeg()}
  expect(parseReminderPicture({...kept, more: 1})).toEqual(kept)
  expect(parseReminderPicture({...kept, kind: 'm.video'})?.kind).toBe('m.video')
  const odd = [
    null, 7, {}, {...kept, kind: 'm.sticker'}, {...kept, kind: ['m.image']}, {kind: 'm.image'},
    ...[
      7, '', 'https://example.org/a.jpg', 'mxc://x/lake', `data:image/jpeg;base64,${kept.jpeg}`, `${kept.jpeg}" onerror="x`, `${kept.jpeg}\n`,
      btoa('<svg xmlns="http://www.w3.org/2000/svg"/>'), btoa('\x89PNG\r\n\x1A\n0000'), btoa('\xFF\xD8\xFF'), jpeg(65, 600, 64), jpeg(64, 600, 65), jpeg(65_000, 600, 65_000, '\xFF\xC0\0\x11\x08\0@\0@\x03'), btoa(atob(kept.jpeg).slice(1)), btoa(`xx${atob(kept.jpeg).slice(2)}`), btoa(atob(kept.jpeg).replace('\xC0', '\xC9')), jpeg(64, 4600), kept.jpeg.slice(0, -1),
    ].map(one => ({...kept, jpeg: one})),
  ]
  for (const one of odd) expect(parseReminderPicture(one), JSON.stringify(one)?.slice(0, 80)).toBeNull()
})

/** A browser that can draw. */
const draws = () => {
  const drawImage = vi.fn()
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({width: 300, height: 200, close: () => {}})))
  vi.stubGlobal('document', {createElement: () => ({getContext: () => ({fillRect: () => {}, drawImage}), toDataURL: (type: string) => `data:${type};base64,${jpeg()}`})})
  return drawImage
}

it('makes one of a photo that was loaded, from its middle, and never of one that isn’t here or is hidden', async () => {
  const drawImage = draws()
  const pictures = createLoadedPictures()
  expect(await pictures.forReminder(photo())).toBeNull()
  const file = new Blob(['x'])
  pictures.note(photo(), file)
  pictures.note(photo({content: {source: 'mxc://x/none'}}), null)
  expect(await pictures.forReminder(photo())).toEqual({kind: 'm.image', jpeg: jpeg()})
  expect(drawImage.mock.lastCall!.slice(1)).toEqual([50, 0, 200, 200, 0, 0, 64, 64])
  const others = [{content: {source: 'mxc://x/other'}}, {content: {source: 'mxc://x/lake', thumbnail: 'mxc://x/another'}}, {content: {source: 'mxc://x/none'}}, {content: {source: null}}, {attachment: {spoiler: ''}}, {kind: 'm.file'}, {kind: 'm.sticker'}]
  for (const other of others) expect(await pictures.forReminder(photo(other)), JSON.stringify(other)).toBeNull()
})

it('goes without if the browser can’t draw it, or never answers', async () => {
  draws()
  const [pictures, file] = [createLoadedPictures(), new Blob(['x'])]
  pictures.note(photo(), file)
  vi.stubGlobal('createImageBitmap', async () => { throw new Error('no') })
  expect(await pictures.forReminder(photo())).toBeNull()
  vi.useFakeTimers()
  vi.stubGlobal('createImageBitmap', () => new Promise(() => {}))
  const asked = pictures.forReminder(photo())
  await vi.advanceTimersByTimeAsync(2000)
  expect(await asked).toBeNull()
})
