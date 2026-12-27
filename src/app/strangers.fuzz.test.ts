import {decode} from 'blurhash'
import fc from 'fast-check'
import {expect} from 'vitest'
import {toAttachment} from '@/chat/attachments'
import {toMessage} from '@/chat/message'
import {safeMimeType} from '@/chat/mimeType'
import type {SendStateView, TimelineItemContentView, TimelineItemView} from '@/engine/generated/protocol'
import {formatDuration, formatSize} from '@/features/format'
import {frameOf} from '@/features/media/frame'
import {markMatches} from '@/features/searchHighlight'
import {fuzz} from '@/fuzz.testing'
import {formatDay, formatTime, formatWhen} from './dates'
import {hueOf, initialsOf} from './pictureText'

// Whoever sends a message, and their server, choose what's in it. Nothing they choose may break the
// screen it's shown on.

const text = fc.string({unit: 'binary', maxLength: 30})
const anything = fc.oneof(fc.anything(), text)
/** Larger than any number that is exact, too, as JSON may have it. */
const count = fc.oneof(fc.nat(5000), fc.double(), fc.maxSafeInteger(), fc.constantFrom(0, -1, NaN, Infinity, 1e308))

const [aText, aNumber] = [fc.oneof(text, anything), fc.oneof(count, anything)]
const attachment = fc.record({
  kind: fc.constantFrom('image', 'video', 'audio', 'file', 'sticker'),
  filename: aText, body: anything, mime: aText, size: aNumber,
  width: aNumber, height: aNumber, duration_ms: aNumber, voice: fc.oneof(fc.boolean(), anything),
  waveform: fc.oneof(fc.array(aNumber, {maxLength: 20}), anything), animated: anything, spoiler: aText,
  blurhash: fc.oneof(fc.string({maxLength: 40}), fc.constant('LEHV6nWB2yk8pyo0adR*.7kCMdnj'), anything),
}, {requiredKeys: ['kind']}) as unknown as fc.Arbitrary<TimelineItemContentView>
const progress = fc.record({status: fc.constant('sending'), progress: fc.option(fc.record({current: fc.nat(3), total: fc.nat(3)}))}) as unknown as fc.Arbitrary<SendStateView>

fuzz('makes something that can be shown of whatever comes with a file', 400, fc.property(attachment, fc.option(progress), (content, state) => {
  const given = toAttachment(content, state)!
  expect(typeof given.filename === 'string' && given.filename !== '').toBe(true)
  for (const size of [given.size, given.width, given.height, given.durationMs]) expect(size === null || (Number.isFinite(size) && size > 0)).toBe(true)
  expect(given.waveform.every(level => level >= 0 && level <= 1)).toBe(true)
  expect(given.spoiler === null || typeof given.spoiler === 'string').toBe(true)
  if (given.upload) expect(Number.isFinite(given.upload.sent / given.upload.total)).toBe(true)
  if (given.durationMs) expect(formatDuration(given.durationMs / 1000)).toMatch(/^(\d+:)?\d+:\d\d$/)
  if (given.size) expect(formatSize(given.size)).not.toMatch(/NaN|Infinity/)
  if (given.blurhash) expect(decode(given.blurhash, 4, 4).length).toBe(64)
  for (const sticker of [true, false]) {
    const frame = frameOf(given, sticker)
    if (frame) for (const side of [frame.width, frame.height]) expect(side > 0 && side < 2000).toBe(true)
  }
}))

fuzz('never gives a file a type that can run', 300, fc.property(
  fc.oneof(text, fc.tuple(fc.constantFrom('image/', 'IMAGE/', 'text/', 'application/', 'audio/', ' video/'), fc.constantFrom('svg+xml', 'html', 'png', 'xhtml+xml', 'ogg'), fc.constantFrom('', ';a=b', ' ', ',text/html', '\n')).map(all => all.join(''))),
  type => {
    // What browsers treat as a page: HTML, and everything that counts as XML (MIME Sniffing Standard, 4.6).
    expect(safeMimeType(type)).not.toMatch(/^(text\/|application\/(?!octet-stream$))|\+xml$/)
  }))

fuzz('shows a piece of the message a search found, with only the words marked that were searched', 150, fc.property(
  fc.array(fc.oneof(fc.constantFrom('lake', 'Lake', '湖', '湖水', ' ', '  ', '\n', '👍', '(a+)+$'), text), {maxLength: 60}), fc.uniqueArray(fc.constantFrom('lake', '湖', '湖水', '(a+)+$', '👍', '\\'), {maxLength: 3}), (said, words) => {
    const body = said.join('')
    const parts = markMatches(body, words)
    const cut = parts[0]?.text === '…' && !parts[0].matches ? parts.slice(1) : parts
    const shown = cut.map(part => part.text).join('')
    expect(body.replace(/\s+/g, ' ')).toContain(shown)
    expect(shown.length).toBeLessThanOrEqual(400)
    expect(shown.isWellFormed()).toBe(body.isWellFormed())
    for (const part of parts) if (part.matches) expect(words).toContain(part.text.toLowerCase())
  }))

fuzz('stands in for a picture with any name', 300, fc.property(fc.oneof(text, fc.string({unit: 'grapheme'})), name => {
  expect([...initialsOf(name)].length).toBeLessThanOrEqual(6) // some letters become several in capitals
  expect(initialsOf(name)).not.toMatch(/\s/)
  expect(hueOf(name)).toBeLessThan(8)
  expect(hueOf(name)).toBeGreaterThanOrEqual(0)
}))

/** As the engine passes it on: any whole number that JSON can hold. */
const time = fc.oneof(fc.maxSafeNat(), fc.nat(), fc.constantFrom(0, Number.MAX_SAFE_INTEGER))
const item = fc.record({
  id: text, row: fc.constantFrom('message', 'state'), event_id: fc.option(text), sender: fc.option(text), sender_name: fc.option(text), sender_name_ambiguous: fc.boolean(),
  is_own: fc.boolean(), timestamp: time, reactions: fc.constant([]), send_state: fc.constant(null), shield: fc.constant(null),
  content: fc.oneof(attachment, fc.record({kind: fc.constantFrom('message', 'location', 'gallery', 'unable_to_decrypt', 'redacted', 'poll', 'something new'), msgtype: text, body: text})),
}) as unknown as fc.Arbitrary<TimelineItemView>

fuzz('makes a message of anything the engine calls one, says who sent it, and can show when', 300, fc.property(item, given => {
  const message = toMessage(given, '!r:x', '@me:x')
  if (!given.sender || given.content.kind === 'redacted' || (given.row !== 'message' && !message)) {
    expect(message).toBeNull()
    return
  }
  for (const format of [formatTime, formatDay, formatWhen]) expect(typeof format(message!.sentAt, Date.now())).toBe('string')
  expect(message!.senderId).toBe(given.sender)
  expect(message!.senderName).not.toBe('')
  if (given.sender_name_ambiguous) expect(message!.senderName).toContain(given.sender)
}))
