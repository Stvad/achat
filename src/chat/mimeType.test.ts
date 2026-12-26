import {expect, it} from 'vitest'
import {safeMimeType} from './mimeType'

it('never keeps a type that could run script on our origin', () => {
  expect(safeMimeType('audio/ogg; codecs=opus')).toBe('audio/ogg')
  expect(safeMimeType('image/png')).toBe('image/png')
  for (const type of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'video/svg+xml', 'audio/x+xml', undefined, null])
    expect(safeMimeType(type)).toBe('application/octet-stream')
})
