import {expect, it, vi} from 'vitest'
import {previewWords} from '@/chat/words'
import {isPublic, readLink, type Asked, type Told} from './reader'

const AT = 'https://example.org/post'
interface Served {body: string | Uint8Array<ArrayBuffer> | ReadableStream; type?: string; status?: number; url?: string}
/** What's on the internet. */
const world = (served: Record<string, Served>) => vi.fn<typeof fetch>(async address => {
  const found = served[address as string]
  if (!found) throw new TypeError('Failed to fetch')
  const {body, type = 'text/html', status = 200, url = address as string} = found
  return Object.defineProperty(new Response(body, {status, headers: {'content-type': type}}), 'url', {value: url})
})
const draw = vi.fn(async (bytes: Uint8Array<ArrayBuffer>) => bytes.buffer)
const read = async (load: ReturnType<typeof world>, asked: Asked = {address: AT}) => {
  const told: Exclude<Told, string>[] = []
  const error = await readLink(asked, found => void told.push(found), {load, draw}).then(() => null, (error: Error) => error.message)
  return {told: told.map(each => ('picture' in each ? each.picture.byteLength : each)), error}
}
/** The beginning of a PNG of that size, which is all that's looked at here. */
const png = (width: number, height: number) => {
  const view = new DataView(new ArrayBuffer(24))
  ;[...'\x89PNG\r\n\x1A\n\0\0\0\rIHDR'].forEach((char, i) => view.setUint8(i, char.charCodeAt(0)))
  view.setUint32(16, width)
  view.setUint32(20, height)
  return new Uint8Array(view.buffer)
}
const page = (title: string, picture = '') => `<title>${title}</title>${picture && `<meta property="og:image" content="${picture}">`}`

it('tells the words, and then the picture', async () => {
  const load = world({[AT]: {body: page('A post', '/a.png')}, 'https://example.org/a.png': {body: png(800, 400), type: 'image/png'}})
  expect(await read(load)).toEqual({told: [{title: 'A post', description: ''}, 24], error: null})
  for (const [, how] of load.mock.calls) expect(how).toEqual({credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store'})
})

it('takes from an interface only text, and only from where it was told', async () => {
  const body = JSON.stringify({title: 'A song', by: {name: 'Somebody'}, thumb: 5, constructor: {name: 'no'}})
  const load = world({[AT]: {body, type: 'application/json'}})
  const asked = (fields: Asked['fields']) => read(load, {address: AT, fields})
  expect(await asked({title: 'title', description: 'by.name', picture: 'thumb'})).toEqual({told: [{title: 'A song', description: 'Somebody'}], error: null})
  expect((await asked({title: 'title', description: 'toString.name'})).told).toEqual([{title: 'A song', description: ''}])
  expect((await asked({title: 'by'})).told).toEqual([])
})

it('reads other alphabets as they were written', async () => {
  const cyrillic = Uint8Array.from([...'<title>'].map(char => char.charCodeAt(0)).concat([0xCF, 0xF0, 0xE8, 0xE2, 0xE5, 0xF2], [...'</title>'].map(char => char.charCodeAt(0))))
  expect((await read(world({[AT]: {body: cyrillic, type: 'text/html; charset=windows-1251'}}))).told).toEqual([{title: 'Привет', description: ''}])
  expect((await read(world({[AT]: {body: page('Grüße'), type: 'text/html; charset=nonsense'}}))).told).toEqual([{title: 'Grüße', description: ''}])
})

it('makes words short', async () => {
  const {told} = await read(world({[AT]: {body: page('a'.repeat(5000))}}))
  expect((told[0] as {title: string}).title).toHaveLength(1000)
})

it('gives no half of an emoji to a message, which couldn’t be sent then', async () => {
  const titles = [
    (await read(world({[AT]: {body: '{"title": "cut \\ud83d"}', type: 'application/json'}}), {address: AT, fields: {title: 'title'}})).told[0],
    (await read(world({[AT]: {body: `<meta property="og:title" content="Hi${' '.repeat(997)}😀">`}}))).told[0],
  ].map(told => previewWords(told as {title: string; description: string}).title)
  expect(titles).toEqual(['cut \uFFFD', 'Hi \uFFFD'])
})

it.each([
  ['it doesn’t answer', {}],
  ['it says no', {[AT]: {body: page('Not found'), status: 404}}],
  ['it’s no page', {[AT]: {body: page('A post'), type: 'application/pdf'}}],
  ['it leads to somewhere at home', {[AT]: {body: page('Router'), url: 'https://192.168.0.1/'}}],
])('tells nothing if %s', async (_, served: Record<string, Served>) => {
  expect(await read(world(served))).toEqual({told: [], error: expect.any(String) as string})
})

/** One that never ends, and what was taken of it. */
const endless = (first: string) => {
  let taken = 0
  let isOver = false
  const body = new ReadableStream({
    pull: controller => {
      const bytes = new TextEncoder().encode(taken ? ' '.repeat(100_000) : first)
      taken += bytes.length
      controller.enqueue(bytes)
    },
    cancel: () => { isOver = true },
  })
  return {body, taken: () => taken, isOver: () => isOver}
}
it('reads only the beginning of a long page, and no picture that’s too large', async () => {
  const [long, large] = [endless(page('A post', 'https://example.org/a.png')), endless(' ')]
  const {told, error} = await read(world({[AT]: {body: long.body}, 'https://example.org/a.png': {body: large.body, type: 'image/png'}}))
  expect([told, error]).toEqual([[{title: 'A post', description: ''}], 'It’s too large.'])
  expect([long.isOver(), large.isOver()]).toEqual([true, true])
  expect(long.taken()).toBeLessThan(1_000_000)
  expect(large.taken()).toBeLessThan(6_000_000)
})

it.each([['of too many pixels', png(5000, 5000)], ['that’s none', 'hello']])('doesn’t unpack a picture %s', async (_, body) => {
  draw.mockClear()
  expect((await read(world({[AT]: {body: page('A post', '/a.png')}, 'https://example.org/a.png': {body}}))).told).toEqual([{title: 'A post', description: ''}])
  expect(draw).not.toHaveBeenCalled()
})

it.each(['https://10.0.0.1/a.png', 'http://example.org/a.png', 'data:image/png;base64,AAAA'])('doesn’t load a picture from %s', async picture => {
  const load = world({[AT]: {body: page('A post', picture)}})
  expect((await read(load)).told).toEqual([{title: 'A post', description: ''}])
  expect(load).toHaveBeenCalledOnce()
})

it('knows what’s on the internet', () => {
  const yes = ['https://example.org', 'https://example.org:8443/a', 'https://xn--80ak6aa92e.com/', 'https://1.example.org/', 'https://local.example.org']
  const no = ['http://example.org', 'https://a:b@example.org', 'https://a@example.org', 'https://localhost', 'https://localhost.', 'https://router', 'https://nas.local', 'https://nas.LOCAL.', 'https://a.home.arpa', 'https://a.internal',
    'https://127.0.0.1', 'https://2130706433', 'https://0x7f.1', 'https://8.8.8.8', 'https://[::1]/', 'https://[fd00::1]', 'ftp://example.org', 'example.org', '']
  expect([yes.filter(each => !isPublic(each)), no.filter(isPublic)]).toEqual([[], []])
})
