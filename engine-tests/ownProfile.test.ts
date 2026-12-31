// Her own name and picture, and what somebody else then sees. How a picture is cut needs a browser, and is in scripts/browser/tall-sheet.scenario.mjs.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {refusal} from './network.ts'
import {uploadEncrypted} from './shared.ts'

it('has others see her new name and that her picture is gone, and keeps why a change failed until the next one', async () => {
  const {alice, bob, open, phone} = await people()
  const asBobSees = () => bob.getProfileInfo(alice.getUserId()!)
  const {url} = await uploadEncrypted(alice, new TextEncoder().encode('a picture'))
  await alice.setAvatarUrl(url)
  const {chat: {ownProfile}} = await open()
  await ownProfile.load()
  expect(ownProfile.current()).toMatchObject({id: alice.getUserId(), picture: url})
  await ownProfile.rename('Alice the Great')
  expect((await asBobSees()).displayname).toBe('Alice the Great')

  const asked = Promise.withResolvers<void>()
  const answer = Promise.withResolvers<Response>()
  phone.network.between = (request, send) => {
    if (request.method !== 'PUT' || !request.url.includes('/displayname')) return send(request)
    asked.resolve()
    return answer.promise
  }
  const refused = expect(ownProfile.rename('Alice again')).rejects.toThrow('Names are closed today')
  await asked.promise
  expect(ownProfile.saving()).toEqual({now: true, error: ''})
  answer.resolve(refusal(403, 'M_FORBIDDEN', {error: 'Names are closed today'}))
  await refused
  expect(ownProfile.saving()).toEqual({now: false, error: expect.stringContaining('Names are closed today')})
  expect(ownProfile.current()!.name).toBe('Alice the Great')
  phone.network.between = null
  await ownProfile.rename('Alice again')
  expect(ownProfile.saving()).toEqual({now: false, error: ''})
  expect(await asBobSees()).toMatchObject({displayname: 'Alice again', avatar_url: url})

  await ownProfile.setPicture(null)
  expect(ownProfile.current()!.picture).toBeNull()
  await soon(async () => expect((await asBobSees()).avatar_url ?? '').toBe(''))
})
