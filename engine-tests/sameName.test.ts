// Somebody takes the name of a person who has left. How names are told apart is in src/chat/people.test.ts and lookalike.test.ts.
import type {MatrixClient} from 'matrix-js-sdk'
import {expect, it, onTestFinished} from 'vitest'
// @ts-expect-error A script without types.
import * as fixture from '../scripts/browser/fixture.mjs'
import {people, soon} from './achat.ts'

const {device} = fixture as {device(homeserver: string, user: string, options: {register: true}): Promise<MatrixClient>}

it('says whose each message is, also of whoever isn’t there any more, and gives the picture of who has one', async () => {
  const {alice, bob, homeserver, open} = await people()
  const jonas = await device(homeserver, `jonas-of-${alice.getUserIdLocalpart()}`, {register: true})
  onTestFinished(() => jonas.stopClient())
  const picture = 'mxc://localhost/abc'
  await Promise.all([bob.setDisplayName('Mika Lund'), bob.setAvatarUrl(picture), jonas.setDisplayName('Jonas Feld')])
  const {room_id: room} = await alice.createRoom({name: 'Lake weekend', invite: [bob.getUserId()!, jonas.getUserId()!]})
  await Promise.all([bob, jonas].map(each => each.joinRoom(room)))
  await bob.sendTextMessage(room, 'I found the old map')
  await jonas.sendTextMessage(room, 'who brings the stove?')

  const {chat, untilItHas} = await open()
  await untilItHas(room)
  const said = () => chat.messages(room).map(({body, senderName, senderPicture}) => [body, senderName, senderPicture])
  await soon(() => expect(said()).toEqual([['I found the old map', 'Mika Lund', picture], ['who brings the stove?', 'Jonas Feld', null]]))
  await jonas.leave(room)
  await bob.setDisplayName('Jonas Feld')
  const [mika, him] = [bob, jonas].map(each => `Jonas Feld (${each.getUserId()})`)
  await soon(async () => {
    expect(said()).toEqual([['I found the old map', mika, picture], ['who brings the stove?', him, null]])
    expect(await chat.people.former(room, jonas.getUserId()!)).toMatchObject({id: jonas.getUserId(), name: him})
  })
  await bob.sendTextMessage(room, 'It’s me, Jonas, with a new account')
  await soon(() => expect(said().at(-1)).toEqual(['It’s me, Jonas, with a new account', mika, picture]))
})
