// On a new device, search reads the history while the keys are still coming. What it can read then, the engine's own store may still have encrypted.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {keysInBackup} from './shared.ts'

it('finds an edited message by its new words, although search read it right when its key came', async () => {
  const {alice, open, newRoom, phone} = await people()
  const rooms = await Promise.all([0, 1, 2].map(async i => {
    const {id, say} = await newRoom(`Room ${i}`)
    const edited = await say(`We meet at noon${i}`)
    await say(`* We meet at the jetty${i}`, {'m.new_content': {msgtype: 'm.text', body: `We meet at the jetty${i}`}, 'm.relates_to': {rel_type: 'm.replace', event_id: edited}})
    for (let n = 0; n < 28; n++) await say(`kayak ${n}`)
    return {id, key: Promise.withResolvers<void>()}
  }))
  await keysInBackup(alice, 4)
  let held: number | null = null
  phone.network.between = async (request, send) => {
    const url = decodeURIComponent(request.url)
    const at = rooms.findIndex(({id}) => url.includes(id))
    const answer = await send(request)
    if (at >= 0 && url.includes('/room_keys/keys')) rooms[at]!.key.resolve()
    if (at >= 0 && url.includes('/messages') && url.includes('not_types')) { // only the search asks like that
      held ??= at
      await rooms[at]!.key.promise
      await new Promise(resolve => setTimeout(resolve, 4)) // eslint-disable-line tests/no-waiting -- the engine has the key by then, and is still decrypting, which nothing outside shows
    }
    return answer
  }
  const {chat, unlock, untilItHas} = await open()
  for (const {id} of rooms) {
    await untilItHas(id)
    await chat.history.loadOlder(id)
  }
  await soon(() => expect(held).not.toBeNull())
  await unlock()
  const found = async (words: string) => (await chat.search.messages(words)).found.map(({body}) => body)
  await soon(async () => expect(await found('meet')).toHaveLength(3))
  await soon(async () => expect(await found(`jetty${held}`)).toEqual([`We meet at the jetty${held}`]))
})
