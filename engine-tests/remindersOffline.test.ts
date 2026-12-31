// Reminders after a start without a connection: the engine opens this device's copy of the list (src/engine/listCopies.ts) with the key that it has.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

it('shows reminders after a start without a connection, from a copy that nobody can read, and changes them only with one', async () => {
  const {roomId, open, phone} = await people()
  const first = await open()
  await Promise.all([first.untilItHas(roomId), first.unlock()])
  const written = () => first.chat.messages(roomId).find(({body}) => body === 'written before achat existed')
  await soon(() => expect(written()?.eventId).toBeTruthy())
  await first.chat.reminders.set(written()!, 1000)
  await soon(() => expect(first.chat.reminders.list()?.[0].text).toBe('written before achat existed')) // as achat looks at each start
  const copy = async () => {
    const cache = await phone.caches.open('achat-list-copies')
    return (await Promise.all((await cache.keys()).map(async ({url}) => (await cache.match(url))!.text()))).join()
  }
  await soon(async () => expect(await copy()).toContain('ciphertext'))
  expect(await copy()).not.toMatch(/reminders|written|revision/)
  await first.stop()

  phone.network.setOnline(false)
  const {chat} = await open()
  const shown = () => chat.reminders.list()?.map(({text, at}) => [text, at])
  await soon(() => expect(shown()).toEqual([['written before achat existed', 1000]]))
  const [{id}] = chat.reminders.list()!
  await expect(chat.reminders.move(id, 2000)).rejects.toThrow('You’re offline')
  expect(shown()).toEqual([['written before achat existed', 1000]])

  phone.network.setOnline(true)
  await soon(() => expect(chat.live()).toBe(true))
  await soon(async () => {
    await chat.reminders.move(id, 3000)
    expect(shown()).toEqual([['written before achat existed', 3000]])
  })
})
