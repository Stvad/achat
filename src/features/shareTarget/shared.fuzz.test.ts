// @vitest-environment node
// Because the forms of the browser that tests have lose a file that is empty.
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {readShared} from './shared'

// Few words, so that fields often repeat or contain each other.
const words = fc.array(fc.constantFrom('lake', 'house', 'https://a.example/lake', 'by the lake', ' ', '\n'), {maxLength: 4}).map(parts => parts.join(' '))
const names = fc.array(fc.constantFrom('lake.jpg', 'lake house.jpg', 'by the lake', 'house.pdf'), {maxLength: 2})
const contents = fc.constantFrom('x', '')
const plain = (text: string) => text.replace(/\s+/g, ' ').trim()

fuzz('keeps everything another app says, but for a title that is a file’s name', 300, fc.asyncProperty(fc.record({title: fc.oneof(words, fc.constant('lake')), text: words, url: words}), names, contents, async (fields, files, inside) => {
  const form = new FormData()
  Object.entries(fields).forEach(([name, text]) => form.set(name, text))
  files.forEach(name => form.append('files', new File([inside], name)))
  const shared = readShared(await new Response(form).formData()) // as the service worker keeps it
  expect(shared?.files.map(({name}) => name) ?? []).toEqual(files)
  expect(shared?.text ?? '').not.toContain('\r')
  // Word for word: a title that is only part of an address isn't in there.
  const said = ` ${plain(shared?.text ?? '')} `
  const saysAll = (part: string) => !plain(part) || said.includes(` ${plain(part)} `)
  for (const part of [fields.text, fields.url]) expect(saysAll(part)).toBe(true)
  const title = fields.title.trim()
  if (!files.some(name => [name, name.split('.')[0]].includes(title))) expect(saysAll(title)).toBe(true)
}))
