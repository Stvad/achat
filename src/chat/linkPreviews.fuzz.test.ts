import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {fakeEngine, item} from './engine.testing'
import {createLinkPreviews, unmatchedIn} from './linkPreviews'

const odd = fc.oneof(fc.constant(undefined), fc.jsonValue())
const often = <T>(...values: T[]) => fc.oneof({weight: 3, arbitrary: fc.constantFrom(...values)}, {weight: 1, arbitrary: odd})
const address = often('https://example.org/post', 'http://example.com', 'https://a@example.net:8080/?b#c', 'javascript:alert(1)', 'data:text/html,hi', 'example.org', '')
const words = fc.oneof(often('A post', '\u202Etxt.exe', ' \n'), fc.string({maxLength: 2000, unit: 'binary'}))
const image = often('mxc://x/small', 'https://example.org/a.png', '{"file":{"url":"mxc://x/small"}}')
const file = fc.oneof(odd, fc.record({url: image, key: odd}, {requiredKeys: []}))
const entry = fc.oneof({weight: 5, arbitrary: fc.record({
  'og:url': address, 'og:title': words, 'og:description': words, 'og:image': image, 'matrix:image:encrypted': file, 'beeper:image:encryption': file, matched_url: fc.oneof({weight: 4, arbitrary: fc.constantFrom(undefined, '')}, odd),
}, {requiredKeys: []})}, {weight: 1, arbitrary: odd})
const list = fc.oneof({weight: 5, arbitrary: fc.array(entry, {maxLength: 6})}, {weight: 1, arbitrary: odd})
const content = fc.oneof({weight: 8, arbitrary: fc.record({'m.url_previews': list, 'com.beeper.linkpreviews': list}, {requiredKeys: []})}, {weight: 1, arbitrary: odd})

fuzz('copes with whatever somebody wrote, and gives only what can be shown', 1000, fc.property(content, given => {
  for (const {url, title, description, picture} of unmatchedIn('!r:x', given)) {
    expect(url).toMatch(/^https?:\/\/[^/]/)
    expect(new URL(url).href).toBe(url)
    for (const line of [title, description]) {
      expect(line).not.toMatch(/[\n\t\u202A-\u202E\u2066-\u2069]/)
      expect([...line].length).toBeLessThan(400)
    }
    expect(title || description || picture, 'there’s something to show').toBeTruthy()
    if (!picture) continue
    const source = picture.content.source as string
    expect(source.startsWith('{') ? (JSON.parse(source) as {file: {url: string}}).file.url : source, 'from Matrix').toMatch(/^mxc:\/\//)
    expect(JSON.stringify(given), 'and named in there').toContain(picture.address)
  }
}))

fuzz('finds in the stored messages what belongs to each, and never more than a few', 200, fc.asyncProperty(fc.array(content, {minLength: 1, maxLength: 5}), async contents => {
  const events = vi.fn(async () => contents.map((each, i) => ({event_id: `$${i}`, content: each})))
  const {of} = createLinkPreviews({engine: fakeEngine({timeline: {events}}).engine, changed: async () => {}})
  const items = contents.map((_, i) => item(String(i), {link_previews_removed: true}))
  items.forEach(one => of('!r:x', one))
  await vi.waitFor(() => expect(events).toHaveBeenCalledOnce())
  await new Promise(resolve => setImmediate(resolve))
  items.forEach((one, i) => {
    const all = [...new Set(unmatchedIn('!r:x', contents[i]).map(({url}) => url))]
    expect(new Set(of('!r:x', one).map(({url}) => url))).toEqual(new Set(all.slice(0, 3)))
  })
}))
