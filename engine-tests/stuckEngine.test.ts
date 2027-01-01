// An engine that can't do anything with what the server says. What counts as that is in src/engine/syncBrake.test.ts, and what achat does then in src/app/App.test.tsx.
// Here: that word of it gets from the worker to the page, and that a fresh engine helps.
import {expect, it} from 'vitest'
import {pause, soon} from './achat.ts'
import {together} from './together.ts'

it('tells the page that it’s stuck, and a fresh one has what was missed', async () => {
  const {start, bob, roomId, phone} = await together()
  const stuck = await start()
  const states: string[] = []
  stuck.engine.onSyncState(state => void states.push(state))
  let asked = 0
  phone.network.between = async (request, send) => {
    if (!new URL(request.url).pathname.endsWith('/sync')) return send(request)
    asked++
    await pause(50) // as a server takes. Without it, the engine can stop asking for rooms altogether (#1050)
    return Response.json({pos: 1}) // it should be text
  }
  await bob.sendTextMessage(roomId, 'said meanwhile') // ends the request that waits for news
  await soon(() => expect(states).toContain('stuck'))
  expect(asked, 'gently').toBeLessThan(40)
  await stuck.stop()
  phone.network.between = null
  const fresh = await start()
  await soon(() => expect(fresh.find('said meanwhile')).toBeDefined())
})
