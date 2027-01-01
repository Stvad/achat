// A conversation with a message that can't be read yet, while the server takes its time.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {hold} from './network.ts'

it.each([['with', true], ['without', false]])('shows what’s saved while the server doesn’t say whether there’s a backup, %s the recovery key, and the locked message once its key is there', async (_, isUnlocked) => {
  const {bob, open, phone, newRoom} = await people()
  const {id: room, say} = await newRoom('Workshop')
  const achat = await open()
  await Promise.all([achat.untilItHas(room), achat.untilBobKnowsIt(), isUnlocked && achat.unlock()])
  const shown = ({chat}: Pick<typeof achat, 'chat'>) => chat.messages(room).map(({kind, body}) => (kind === 'undecryptable' ? kind : body))
  await say('the saw is back')
  await soon(() => expect(shown(achat)).toEqual(['the saw is back']))
  await achat.stop()

  await bob.getCrypto()!.forceDiscardSession(room)
  await say('the drill, too')
  const keys = Promise.withResolvers<void>()
  const letGo = hold(phone, ({url}) => url.includes('/room_keys/'), {rule: async (request, send) => {
    if (request.url.includes('/sync?') && (await request.clone().text()).includes('"conn_id":"encryption"')) await keys.promise
    return send(request)
  }})
  const again = await open()
  await again.untilItHas(room)
  await soon(() => expect(shown(again)).toEqual(['the saw is back', 'undecryptable']))

  keys.resolve()
  letGo()
  await soon(() => expect(shown(again)).toEqual(['the saw is back', 'the drill, too']))
})
