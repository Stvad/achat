import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {readShared} from './shared'

// Few words, so that fields often repeat or contain each other.
const words = fc.array(fc.constantFrom('lake', 'house', 'https://a.example/lake', 'by the lake', ' ', '\n'), {maxLength: 4}).map(parts => parts.join(' '))
const names = fc.array(fc.constantFrom('lake.jpg', 'by the lake', 'house.pdf'), {maxLength: 2})
const plain = (text: string) => text.replace(/\s+/g, ' ').trim()

fuzz('keeps everything another app says, but for a title that is a file’s name', 300, fc.asyncProperty(fc.record({title: words, text: words, url: words}), names, async (fields, files) => {
  const form = new FormData()
  Object.entries(fields).forEach(([name, text]) => form.set(name, text))
  files.forEach(name => form.append('files', new File(['x'], name)))
  const shared = readShared(await new Response(form).formData()) // as the service worker keeps it
  expect(shared?.files.map(({name}) => name) ?? []).toEqual(files)
  const said = plain(shared?.text ?? '')
  for (const part of [fields.text, fields.url]) expect(said).toContain(plain(part))
  if (!files.some(name => name.startsWith(fields.title.trim()))) expect(said).toContain(plain(fields.title))
}))
