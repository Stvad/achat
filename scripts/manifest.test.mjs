import {readFileSync} from 'node:fs'
import {expect, test} from 'vitest'

const {screenshots} = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'))

/** Width and height, from the part of a JPEG that says how it's encoded. */
const sizeOf = file => {
  const bytes = readFileSync(file)
  let at = 2
  while (![0xc0, 0xc2].includes(bytes[at + 1])) at += 2 + bytes.readUInt16BE(at + 2)
  return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)]
}

// Chrome says nothing about a picture that it can't use, and shows the small question instead: https://web.dev/patterns/web-apps/richer-install-ui
test('Chrome can use the pictures it shows when it asks whether to install achat', () => {
  const shapes = {narrow: new Set(), wide: new Set()}
  for (const {src, sizes, type, form_factor: form} of screenshots) {
    const [width, height] = sizeOf(`public${src}`)
    expect([sizes, type], src).toEqual([`${width}x${height}`, 'image/jpeg'])
    const [short, long] = [width, height].sort((a, b) => a - b)
    expect(short >= 320 && long <= 3840 && long <= 2.3 * short, src).toBe(true)
    shapes[form].add(width / height)
  }
  expect([shapes.narrow.size, shapes.wide.size], 'one shape for each kind').toEqual([1, 1])
})
