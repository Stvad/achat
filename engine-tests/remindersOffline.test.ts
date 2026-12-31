// Reminders after a start without a connection: the engine opens this device's copy of the list (src/engine/listCopies.ts) with the key that it has.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

it('shows reminders after a start without a connection, from a copy that nobody can read, and never makes a change from that', async () => {
  const {roomId, open, phone} = await people()
  const first = await open()
  await Promise.all([first.untilItHas(roomId), first.unlock()])
  const written = () => first.chat.messages(roomId).find(({body}) => body === 'written before achat existed')
  await soon(() => expect(written()?.eventId).toBeTruthy())
  let address = ''
  phone.network.between = async (request, send) => {
    if (request.url.endsWith('/dev.achat.reminders')) address = request.url
    return send(request)
  }
  await first.chat.reminders.set(written()!, 1000)
  await soon(() => expect(first.chat.reminders.list()?.[0].text).toBe('written before achat existed')) // as achat looks at each start
  const copy = async () => await (await (await phone.caches.open('achat-list-copies')).match(address))?.text() ?? ''
  await soon(async () => expect(await copy()).toContain('ciphertext'))
  expect(await copy()).not.toMatch(/reminders|written|revision/)
  await first.stop()
  phone.network.between = null

  phone.network.setOnline(false)
  const {chat} = await open()
  const shown = () => chat.reminders.list()?.map(({text, at}) => [text, at])
  await soon(() => expect(shown()).toEqual([['written before achat existed', 1000]]))

  // Connected, but this one entry can't be had: nothing may be made from the copy.
  const saves: string[] = []
  let isUnreachable = true
  phone.network.between = async (request, send) => {
    if (!request.url.includes('dev.achat.reminders')) return send(request)
    if (request.method === 'PUT') saves.push(request.url)
    else if (isUnreachable) throw new TypeError('Failed to fetch')
    return send(request)
  }
  phone.network.setOnline(true)
  await soon(() => expect(chat.live()).toBe(true))
  const [{id}] = chat.reminders.list()!
  await expect(chat.reminders.move(id, 2000)).rejects.toThrow('You’re offline')
  expect([saves, chat.reminders.isCopy(), shown()]).toEqual([[], true, [['written before achat existed', 1000]]])
  isUnreachable = false
  await chat.reminders.move(id, 3000)
  expect([saves.length, chat.reminders.isCopy(), shown()]).toEqual([1, false, [['written before achat existed', 3000]]])
})
