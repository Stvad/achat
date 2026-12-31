// How much is really sent for the list of reminders, once the engine has encrypted it. Pictures in it go by an estimate (`withRoom` in src/chat/reminders.ts).
import {expect, it} from 'vitest'
import {sentSize} from '../src/chat/sentSize.ts'
import {people} from './achat.ts'

it('takes no more room than achat reckons with, and not much less', async () => {
  const {open, phone} = await people()
  const {engine, unlock} = await open()
  await unlock()
  let sent = 0
  phone.network.between = async (request, send) => {
    if (request.method === 'PUT' && request.url.includes('dev.achat.reminders')) sent = (await request.clone().arrayBuffer()).byteLength
    return send(request)
  }
  for (const words of ['', 'x', 'ü👍'.repeat(100), 'a'.repeat(44_800)]) {
    const content = {id: 'list', revision: 1, reminders: [words]}
    await engine.rpc.account.setSealedData({event_type: 'dev.achat.reminders', content})
    expect(sent).toBeGreaterThan(0)
    expect(sentSize(content) - sent, `${sent} bytes`).toBeGreaterThanOrEqual(0)
    expect(sentSize(content) - sent).toBeLessThan(300)
  }
})
