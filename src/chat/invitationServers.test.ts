import {beforeEach, expect, it, vi} from 'vitest'
import {createAccountEntry} from './accountEntry'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createInvitationServers, serverIn} from './invitationServers'

beforeEach(() => localStorage.clear())
const [TYPE, LEFT] = ['dev.achat.invitations', 'dev.achat.left_rooms']
/** The account's data on the server, which other devices can change. */
const account = (content: unknown = null, left: string[] = []) => {
  const server = {content, left: {rooms: left}, isDown: false, writes: 0}
  const answer = <T,>(act: () => T) => async () => { if (server.isDown) throw new Error('offline'); return act() }
  const open = () => {
    const {engine, emit} = fakeEngine({account: {
      data: async ({event_type}: {event_type: string}) => answer(() => structuredClone(event_type === LEFT ? server.left : server.content))(),
      setData: async ({event_type, content}: {event_type: string; content: never}) => answer(() => { server.writes++; server[event_type === LEFT ? 'left' : 'content'] = structuredClone(content); return null })(),
    }})
    const kept = createInvitationServers({engine, userId: '@me:x', changed: async () => {}, onDispose: () => {}} as unknown as ChatCore)
    return {...kept, hear: () => [TYPE, LEFT].forEach(event_type => emit({type: 'account_data_changed', event_type})), connect: () => emit({type: 'sync_status', state: 'live'})}
  }
  return {server, open}
}
const known = (device: ReturnType<ReturnType<typeof account>['open']>) => vi.waitFor(() => expect(device.list()).not.toBeNull())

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
  await vi.waitFor(() => expect(phone.list()).toEqual(['bridge.example.org']))
  await phone.remove('bridge.example.org')
  mac.hear()
  await vi.waitFor(() => expect(mac.list()).toEqual([]))
})

it('keeps what another device has just added, which this one hasn’t heard of, and what a newer version put there', async () => {
  const {server, open} = account()
  const mac = open()
  await known(mac)
  server.content = {servers: ['one.example.org'], later: 1}
  await mac.add('two.example.org')
  expect(server.content).toEqual({servers: ['one.example.org', 'two.example.org'], later: 1})
})

it('says so when that’s no server, and saves nothing', async () => {
  const {server, open} = account()
  await expect(open().add('my bridge')).rejects.toThrow('isn’t the name of a server')
  expect(server.writes).toBe(0)
})

it.each([7, 'x', {servers: 'example.org'}, {servers: [7, null, '*', 'Example.org', '']}])('names no server for what makes no sense (%j)', async content => {
  const device = account(content).open()
  await known(device)
  expect(device.list()).toEqual([])
})

it('knows of none without a connection, and finds out once there is one', async () => {
  const {server, open} = account({servers: ['bridge.example.org']})
  server.isDown = true
  const device = open()
  await expect(device.add('two.example.org')).rejects.toThrow('offline')
  expect(device.list()).toBeNull()
  server.isDown = false
  device.connect()
  await vi.waitFor(() => expect(device.list()).toEqual(['bridge.example.org']))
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
  const full = account({servers: ['bridge.example.org']}, Array.from({length: 300}, (_, i) => `!${i}:x`))
  const other = full.open()
  await known(other)
  other.noteLeft('!left:x')
  await vi.waitFor(() => expect(full.server.writes).toBe(1))
  expect(none.server.writes).toBe(0)
  const left = full.server.left.rooms
  expect([left.length, left[0], left.at(-1)]).toEqual([300, '!1:x', '!left:x'])
})

it('isn’t sure from hearing that something changed until it knows what, and asks again if that fails', async () => {
  vi.useFakeTimers()
  try {
    const {server, open} = account({servers: ['bridge.example.org']})
    const device = open()
    expect(device.isSure()).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(device.isSure()).toBe(true)
    Object.assign(server, {content: {servers: []}, isDown: true})
    device.hear()
    await vi.advanceTimersByTimeAsync(0)
    expect([device.isSure(), device.list()]).toEqual([false, ['bridge.example.org']])
    server.isDown = false
    await vi.advanceTimersByTimeAsync(60_000)
    expect([device.isSure(), device.list()]).toEqual([true, []])
  } finally {
    vi.useRealTimers()
  }
})

it('takes no older answer for the news', async () => {
  const answers: ((content: unknown) => void)[] = []
  const {engine, emit} = fakeEngine({account: {data: () => new Promise(resolve => answers.push(resolve))}})
  const {isSure, known: list} = createAccountEntry({engine, changed: async () => {}, onDispose: () => {}}, TYPE, given => given as object)
  emit({type: 'account_data_changed', event_type: TYPE})
  answers[0]({servers: ['bridge.example.org']})
  await vi.waitFor(() => expect(list()).toEqual({servers: ['bridge.example.org']}))
  expect(isSure()).toBe(false)
  answers[1]({servers: []})
  await vi.waitFor(() => expect([isSure(), list()]).toEqual([true, {servers: []}]))
})

it('remembers a no from before it knows whether there’s such a server, and saves it if there is', async () => {
  for (const servers of [['bridge.example.org'], []]) {
    const {server, open} = account({servers})
    const device = open()
    device.noteLeft('!left:x')
    expect(device.hasLeft('!left:x')).toBe(true)
    await known(device)
    await new Promise(resolve => setImmediate(resolve))
    expect(server.writes).toBe(servers.length)
  }
})

it('saves a no at the next start if that didn’t work before, as when achat was closed', async () => {
  const {server, open} = account({servers: ['bridge.example.org']})
  const device = open()
  await known(device)
  server.isDown = true
  device.noteLeft('!left:x')
  await new Promise(resolve => setImmediate(resolve))
  server.isDown = false
  const next = open()
  expect(next.hasLeft('!left:x')).toBe(true)
  await vi.waitFor(() => expect(server.left).toEqual({rooms: ['!left:x']}))
  await vi.waitFor(() => expect(localStorage.length).toBe(0))
})

it('believes another device whose change came while it was saving its own', async () => {
  let content: unknown = {servers: ['one.example.org', 'two.example.org']}
  const saving = Promise.withResolvers<null>()
  const {engine, emit} = fakeEngine({account: {data: async () => structuredClone(content), setData: () => saving.promise}})
  const {list, isSure, add} = createInvitationServers({engine, userId: '@me:x', changed: async () => {}, onDispose: () => {}} as unknown as ChatCore)
  await vi.waitFor(() => expect(isSure()).toBe(true))
  const added = add('three.example.org')
  await new Promise(resolve => setImmediate(resolve))
  content = {servers: ['two.example.org']}
  emit({type: 'account_data_changed', event_type: TYPE})
  saving.resolve(null)
  await added
  expect([list(), isSure()]).toEqual([['two.example.org'], true])
})

it('remembers a no also on a device with no room left', async () => {
  vi.stubGlobal('localStorage', {getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error('full') }})
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {server, open} = account({servers: ['bridge.example.org']})
  const device = open()
  await known(device)
  server.isDown = true
  device.noteLeft('!left:x')
  expect(device.hasLeft('!left:x')).toBe(true)
  server.isDown = false
  device.connect()
  await vi.waitFor(() => expect(server.left).toEqual({rooms: ['!left:x']}))
  vi.unstubAllGlobals()
  warn.mockRestore()
})

it('never brings back a server that another device takes out while this one saves a no', async () => {
  const {server, open} = account({servers: ['bridge.example.org']})
  const device = open()
  await known(device)
  device.noteLeft('!left:x')
  server.content = {servers: []}
  device.hear()
  await vi.waitFor(() => expect([device.list(), device.isSure()]).toEqual([[], true]))
  await vi.waitFor(() => expect(localStorage.length).toBe(0))
  expect(server.content).toEqual({servers: []})
})

it.each(['connection', 'time'])('saves a no that couldn’t be saved, by itself (after more %s)', async what => {
  vi.useFakeTimers()
  try {
    const {server, open} = account({servers: ['bridge.example.org']})
    const device = open()
    await vi.advanceTimersByTimeAsync(0)
    server.isDown = true
    device.noteLeft('!left:x')
    await vi.advanceTimersByTimeAsync(0)
    server.isDown = false
    if (what === 'connection') device.connect()
    await vi.advanceTimersByTimeAsync(what === 'time' ? 60_000 : 0)
    expect(server.left).toEqual({rooms: ['!left:x']})
  } finally {
    vi.useRealTimers()
  }
})

it('refuses the server of the person’s own account, however it’s typed, and says why', async () => {
  const {server, open} = account()
  const device = open()
  for (const typed of ['x', '@anna:x', 'https://X/']) await expect(device.add(typed)).rejects.toThrow('the server of your own account')
  expect(server.writes).toBe(0)
})

it('leaves that server out also if it’s on the list already', async () => {
  const device = account({servers: ['x', 'bridge.example.org']}).open()
  await known(device)
  expect(device.list()).toEqual(['bridge.example.org'])
})
