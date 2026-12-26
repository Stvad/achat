import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createCaches} from './cache.testing'
import {readShared, type Shared} from './shared'

const link = 'https://maps.example/x'
const formOf = (texts: Record<string, string>, ...files: File[]) => {
  const form = new FormData()
  Object.entries(texts).forEach(([name, text]) => form.set(name, text))
  files.forEach(file => form.append('files', file))
  return form
}
const jpeg = new File(['x'], 'lake.jpg', {type: 'image/jpeg'})
const kept = new Map<string, FormData>()

/** As in a new page: it keeps what it read for as long as one is open. */
const start = async () => {
  vi.resetModules()
  return import('./shared')
}
beforeEach(() => {
  kept.clear()
  vi.stubGlobal('caches', createCaches(kept))
})
afterEach(() => vi.unstubAllGlobals())

it.each<[string, FormData, Partial<Shared> | null]>([
  ['a page from a browser', formOf({title: 'Lake house', text: link}), {text: `Lake house\n${link}`}],
  ['a place whose name is in the text too', formOf({title: 'Lake house', text: `Lake house\n${link}`}), {text: `Lake house\n${link}`}],
  ['a link in every field', formOf({title: link, text: link, url: link}), {text: link}],
  ['a link in its own field', formOf({text: ' look ', url: link}), {text: `look\n${link}`}],
  ['a photo under its own name', formOf({title: 'lake'}, jpeg), {text: '', files: [jpeg]}],
  ['words that happen to be the file’s name', formOf({title: 'lake', text: 'lake'}, jpeg), {text: 'lake', files: [jpeg]}],
  ['a title that is only part of an address', formOf({title: 'Art', url: 'https://a.example/Article'}), {text: 'Art\nhttps://a.example/Article'}],
  ['the same words, spaced differently', formOf({title: 'Lake  house', text: 'Lake house'}), {text: 'Lake  house'}],
  ['a photo with words', formOf({title: 'the lake', text: 'by the lake'}, jpeg), {text: 'by the lake', files: [jpeg]}],
  ['no file, as an empty form field says it', formOf({text: link}, new File([], '')), {text: link, files: []}],
  ['nothing', formOf({title: ' ', text: ''}, new File([], '')), null],
])('reads %s', (_, form, expected) => {
  if (expected) expect(readShared(form)).toMatchObject(expected)
  else expect(readShared(form)).toBeNull()
})

const isGone = async () => !await caches.has('')

it('offers everything that waits, the newest first, until each is forgotten, on the device too', async () => {
  const {shared, subscribeToShared, forgetOne} = await start()
  kept.set('/share', formOf({text: 'from an earlier version'})).set('/share/1', formOf({})).set('/share/2', formOf({text: link}, jpeg))
  const listener = vi.fn()
  subscribeToShared(listener)
  expect(shared()).toBeUndefined()
  await vi.waitFor(() => expect(shared()).toEqual([{key: '/share/2', text: link, files: [jpeg]}, {key: '/share', text: 'from an earlier version', files: []}]))
  await forgetOne(shared()![0])
  expect(shared()!.map(({key}) => key)).toEqual(['/share'])
  expect(kept.has('/share')).toBe(true)
  await forgetOne(shared()![0])
  expect(shared()).toEqual([])
  expect(listener).toHaveBeenCalledTimes(3)
  expect(await isGone()).toBe(true)
})

it('leaves on the device what was only set aside', async () => {
  const {shared, subscribeToShared, setAside} = await start()
  kept.set('/share/1', formOf({text: link}))
  subscribeToShared(() => {})
  await vi.waitFor(() => expect(shared()?.length).toBe(1))
  setAside(shared()![0])
  expect(shared()).toEqual([])
  const again = await start()
  again.subscribeToShared(() => {})
  await vi.waitFor(() => expect(again.shared()?.length).toBe(1))
})

it('offers the rest when one can’t be read', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {shared, subscribeToShared} = await start()
  kept.set('/share/1', formOf({text: link})).set('/share/2', {getAll: () => { throw new Error('broken') }} as never)
  subscribeToShared(() => {})
  await vi.waitFor(() => expect(shared()?.map(({key}) => key)).toEqual(['/share/1']))
  vi.restoreAllMocks()
})

it('leaves nothing on the device when nothing was shared', async () => {
  const {shared, subscribeToShared} = await start()
  subscribeToShared(() => {})
  await vi.waitFor(() => expect(shared()).toEqual([]))
  expect(await isGone()).toBe(true)
})

it('doesn’t bring back what was forgotten while it was being read', async () => {
  const {shared, subscribeToShared, forgetShared} = await start()
  const reading = Promise.withResolvers<FormData>()
  const [key, one] = [{url: '/share/1'}, {formData: () => reading.promise}]
  vi.stubGlobal('caches', {has: async () => true, open: async () => ({keys: async () => [key], match: async () => one}), delete: async () => true})
  subscribeToShared(() => {})
  await forgetShared()
  reading.resolve(formOf({text: link}))
  await new Promise(resolve => setImmediate(resolve))
  expect(shared()).toEqual([])
})
