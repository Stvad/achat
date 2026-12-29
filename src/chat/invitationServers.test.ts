import {expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createInvitationServers, serverIn} from './invitationServers'

const TYPE = 'dev.achat.invitations'
/** The account's data on the server, which other devices can change. */
const account = (content: unknown = null) => {
  const server = {content, isDown: false, writes: 0}
  const answer = <T,>(act: () => T) => async () => { if (server.isDown) throw new Error('offline'); return act() }
  const open = () => {
    const {engine, emit} = fakeEngine({account: {
      data: answer(() => structuredClone(server.content)),
      setData: async ({content}: {content: unknown}) => answer(() => { server.writes++; server.content = structuredClone(content); return null })(),
    }})
    const kept = createInvitationServers({engine, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore)
    return {...kept, hear: () => emit({type: 'account_data_changed', event_type: TYPE}), connect: () => emit({type: 'sync_status', state: 'live'})}
  }
  return {server, open}
}
const known = (device: ReturnType<ReturnType<typeof account>['open']>) => vi.waitFor(() => expect(device.servers()).not.toBeNull())

it.each([
  ['bridge.example.org', 'bridge.example.org'], [' Bridge.Example.org ', 'bridge.example.org'], ['https://bridge.example.org/', 'bridge.example.org'],
  ['@bot:bridge.example.org', 'bridge.example.org'], ['@bot:bridge.example.org:8448', 'bridge.example.org:8448'], ['localhost', 'localhost'], ['[2001:db8::1]:8448', '[2001:db8::1]:8448'],
  ['', null], ['my bridge', null], ['*.example.org', null], ['example.org/path', null], ['example..org', null], ['.example.org', null], ['пример.org', null], ['a'.repeat(300), null],
])('takes “%s” for the server %s', (typed, server) => {
  expect(serverIn(typed)).toBe(server)
})

it('knows on another device what was added, and removed, on this one', async () => {
  const {open} = account()
  const [mac, phone] = [open(), open()]
  await Promise.all([known(mac), known(phone)])
  await mac.add('bridge.example.org')
  phone.hear()
  await vi.waitFor(() => expect(phone.servers()).toEqual(['bridge.example.org']))
  await phone.remove('bridge.example.org')
  mac.hear()
  await vi.waitFor(() => expect(mac.servers()).toEqual([]))
})

it('keeps what another device has just added, which this one hasn’t heard of, and what a newer version put there', async () => {
  const {server, open} = account()
  const mac = open()
  await known(mac)
  server.content = {servers: ['one.example.org'], later: 1}
  await mac.add('two.example.org')
  expect(server.content).toEqual({servers: ['one.example.org', 'two.example.org'], left: [], later: 1})
})

it('says so when that’s no server, and saves nothing', async () => {
  const {server, open} = account()
  await expect(open().add('my bridge')).rejects.toThrow('isn’t the name of a server')
  expect(server.writes).toBe(0)
})

it.each([7, 'x', {servers: 'example.org'}, {servers: [7, null, '*', 'Example.org', '']}])('names no server for what makes no sense (%j)', async content => {
  const device = account(content).open()
  await known(device)
  expect(device.servers()).toEqual([])
})

it('knows of none without a connection, and finds out once there is one', async () => {
  const {server, open} = account({servers: ['bridge.example.org']})
  server.isDown = true
  const device = open()
  await expect(device.add('two.example.org')).rejects.toThrow('offline')
  expect(device.servers()).toBeNull()
  server.isDown = false
  device.connect()
  await vi.waitFor(() => expect(device.servers()).toEqual(['bridge.example.org']))
})

it('remembers on all devices which rooms were left, at once on this one', async () => {
  const {open} = account({servers: ['bridge.example.org']})
  const [mac, phone] = [open(), open()]
  await Promise.all([known(mac), known(phone)])
  mac.noteLeft('!left:x')
  expect(mac.hasLeft('!left:x')).toBe(true)
  await vi.waitFor(() => {
    phone.hear()
    expect(phone.hasLeft('!left:x')).toBe(true)
  })
  expect(phone.hasLeft('!other:x')).toBe(false)
})

it('notes nothing for who has no such server, and no more than fits', async () => {
  const none = account()
  const device = none.open()
  await known(device)
  device.noteLeft('!left:x')
  expect(device.hasLeft('!left:x')).toBe(false)
  const full = account({servers: ['bridge.example.org'], left: Array.from({length: 300}, (_, i) => `!${i}:x`)})
  const other = full.open()
  await known(other)
  other.noteLeft('!left:x')
  await vi.waitFor(() => expect(full.server.writes).toBe(1))
  expect(none.server.writes).toBe(0)
  const {left} = full.server.content as {left: string[]}
  expect([left.length, left[0], left.at(-1)]).toEqual([300, '!1:x', '!left:x'])
})
