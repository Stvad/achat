import fc from 'fast-check'
import {expect} from 'vitest'
import {addressIn, messageLink} from '@/chat/address'
import {fuzz} from '@/fuzz.testing'
import {panelHref, readRoute, screenHref, threadHref} from './route'

const words = fc.string({unit: 'binary', maxLength: 12})
/** What means something in an address is hardly ever among random signs. */
const some = fc.string({unit: fc.oneof(fc.constantFrom('/', '%', '#', '?'), fc.string({unit: 'binary', minLength: 1, maxLength: 1})), minLength: 1, maxLength: 12})

fuzz('every link to a room, thread, panel or screen leads back to it', 200, fc.property(some, some, some, fc.option(some), (room, name, argument, threadId) => {
  expect(readRoute(threadHref(room, threadId))).toEqual({screen: null, roomId: room, around: null, at: null, isThreadInstead: false, threadId, panel: null, argument: null})
  expect(readRoute(panelHref(room, name, argument, threadId))).toEqual({screen: null, roomId: room, around: null, at: null, isThreadInstead: false, threadId, panel: name, argument})
  expect(readRoute(screenHref(name, argument))).toEqual({screen: name, roomId: null, around: null, at: null, isThreadInstead: false, threadId: null, panel: null, argument})
}))

fuzz('any address of the app leads somewhere, and never both to a room and a screen', 300, fc.property(
  fc.constantFrom('', '#', '#/room/', '#/screen/', '#/room', '%'), fc.array(fc.oneof(words, fc.constantFrom('/', '%', '%2F', '%E0%A4%A')), {maxLength: 5}), (start, rest) => {
    const {screen, roomId, panel, argument} = readRoute(start + rest.join(''))
    expect([screen, roomId, panel, argument].every(part => part === null || part !== '')).toBe(true)
    if (roomId === null) expect(panel).toBeNull()
    if (screen !== null) expect(roomId).toBeNull()
    if (screen === null && roomId === null) expect(argument).toBeNull()
  }))

// What the Matrix specification allows in an id, historical ones included where they can be told apart.
const letters = (from: string, minLength = 1) => fc.string({unit: fc.constantFrom(...from), minLength, maxLength: 10})
const server = fc.tuple(letters('abcz019-.'), fc.option(fc.nat(65535))).map(([host, port]) => (port === null ? host : `${host}:${port}`))
const person = fc.tuple(letters('abz059._=-/+'), server).map(([name, host]) => `@${name}:${host}`)
const alias = fc.tuple(fc.string({unit: 'grapheme', minLength: 1, maxLength: 8}).filter(name => !/[\s:\0]/.test(name)), server).map(([name, host]) => `#${name}:${host}`)
const roomId = fc.tuple(letters('abzABZ059_-'), fc.option(server)).map(([id, host]) => (host === null ? `!${id}` : `!${id}:${host}`))
const eventId = letters('abzABZ059_-').map(id => `$${id}`)

fuzz('recognises every Matrix id, by itself and in a link', 300, fc.property(
  fc.oneof(person, alias, roomId), fc.option(eventId), fc.array(server, {maxLength: 3}), (id, message, via) => {
    const isPerson = id.startsWith('@')
    expect(addressIn(` ${id}\n`)).toEqual(isPerson ? {kind: 'person', id} : {kind: 'room', address: id, via: [], messageId: null})
    const link = `https://matrix.to/#/${[id, ...(message ? [message] : [])].map(encodeURIComponent).join('/')}${via.length ? `?${via.map(one => `via=${encodeURIComponent(one)}`).join('&')}` : ''}`
    const expected = isPerson ? {kind: 'person', id} : {kind: 'room', address: id, via, messageId: message}
    expect(addressIn(link)).toEqual(expected)
    // As it is after a tap on it (followMatrixLinks).
    expect(addressIn(readRoute(screenHref('join', new URL(link).href)).argument!)).toEqual(expected)
  }))

fuzz('every link to a message leads back to it', 200, fc.property(roomId, eventId, server, (room, message, via) => {
  expect(addressIn(messageLink(room, message, via))).toEqual({kind: 'room', address: room, via: [via], messageId: message})
}))

fuzz('gives nothing but a proper id or nothing for any text', 300, fc.property(
  fc.array(fc.oneof(words, fc.constantFrom('https://matrix.to/#/', '@', '!', '#', '$', ':', '/', '?via=', '%', '%40')), {maxLength: 8}), parts => {
    const found = addressIn(parts.join(''))
    if (!found) return
    expect(found.kind === 'person' ? found.id : found.address).toMatch(found.kind === 'person' ? /^@\S+:\S+$/ : /^(#\S+:\S+|!\S+)$/)
  }))
