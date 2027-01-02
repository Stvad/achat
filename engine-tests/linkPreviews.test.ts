// The previews of links that came with messages: what the engine reads of them, and what it leaves to achat. How they look is in src/features/linkPreviews.test.tsx.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {uploadEncrypted} from './shared.ts'

const URL = 'https://example.org/post'
const about = {'og:url': `${URL}?from=chat`, 'og:title': 'A post', 'og:description': 'About it'}

it('shows those that arrive, also from a bridge, and loads their encrypted pictures', async () => {
  const {bob, newRoom, open} = await people()
  const {id: room, say} = await newRoom('Links')
  const {chat, unlock, untilItHas, untilBobKnowsIt} = await open()
  await untilItHas(room)
  await unlock()
  await untilBobKnowsIt()
  const file = await uploadEncrypted(bob, new TextEncoder().encode('small'))
  const previewsOf = (words: string) => chat.messages(room).find(({body}) => body === words)?.linkPreviews
  const standard = `${URL} by the standard`
  const messages = {
    [standard]: {'m.url_previews': [{...about, 'matrix:matched_url': URL, 'matrix:image:encrypted': file}]},
    // As the bridge to Messenger writes it: it doesn't say which address in the text it's about.
    'from a bridge': {'com.beeper.linkpreviews': [{...about, 'beeper:image:encryption': file}]},
    [`${URL} without any`]: {'m.url_previews': []},
    [`${URL} only the address`]: {'m.url_previews': [{'matrix:matched_url': URL}]},
    'not in the text': {'m.url_previews': [{...about, 'matrix:matched_url': URL}]},
  }
  const ids: string[] = []
  for (const [body, more] of Object.entries(messages)) ids.push(await say(body, more))
  await soon(() => expect(Object.keys(messages).map(body => previewsOf(body)?.map(({url, title, description}) => [url, title, description]))).toEqual([
    [[URL, 'A post', 'About it']], [[about['og:url'], 'A post', 'About it']], [], [], [],
  ]))
  for (const body of [standard, 'from a bridge']) expect(await (await chat.attachments.preview(previewsOf(body)![0].picture!))?.text()).toBe('small')

  // An edit brings its own, or none.
  await say('* changed', {'m.new_content': {msgtype: 'm.text', body: 'changed'}, 'm.relates_to': {rel_type: 'm.replace', event_id: ids[1]}})
  await say(`* ${URL} changed too`, {'m.new_content': {msgtype: 'm.text', body: `${URL} changed too`, 'm.url_previews': [{'matrix:matched_url': URL, 'og:title': 'Another'}]}, 'm.relates_to': {rel_type: 'm.replace', event_id: ids[0]}})
  await soon(() => expect([previewsOf('changed'), previewsOf(`${URL} changed too`)?.map(({title}) => title)]).toEqual([[], ['Another']]))
})

it('shows none beside a message that can’t be decrypted, where the server could have put them', async () => {
  const {bob, newRoom, open} = await people()
  const {id: room, say} = await newRoom('Links')
  const {chat, unlock, untilItHas, untilBobKnowsIt} = await open()
  await untilItHas(room)
  await unlock()
  await untilBobKnowsIt()
  const locked = {algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'AwgAEnAB', session_id: 'nobody has it', sender_key: 'k', device_id: 'D', body: URL, 'm.url_previews': [{...about, 'matrix:matched_url': URL}]}
  const sent = await fetch(`${bob.baseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/send/m.room.encrypted/locked`, {method: 'PUT', headers: {Authorization: `Bearer ${bob.getAccessToken()}`}, body: JSON.stringify(locked)})
  expect(sent.ok).toBe(true)
  await say(URL, {'m.url_previews': [{...about, 'matrix:matched_url': URL}]})
  await soon(() => expect(chat.messages(room).map(({kind, linkPreviews}) => [kind, linkPreviews.length])).toEqual([['undecryptable', 0], ['m.text', 1]]))
})
