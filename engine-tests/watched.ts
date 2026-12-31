// Around each test: what happened in it is noted, for when it fails.
import {aroundEach, onTestFailed} from 'vitest'
import {startTimeline} from './shared.ts'

aroundEach(async (run, {task}) => {
  const timeline = startTimeline()
  const began = new Date().toISOString()
  onTestFailed(() => console.error(`What happened in “${task.name}”, by seconds from ${began}:\n${timeline.read()}`))
  await timeline.during(run)
})

// Node gives up on a connection after 10 seconds, and a browser only much later. The homeserver of these tests can be that busy.
await fetch('data:,') // makes what holds the connections
const place = Symbol.for('undici.globalDispatcher.2')
const all = globalThis as unknown as Record<symbol, {constructor: new (options: object) => never} | undefined>
if (all[place]) all[place] = new all[place].constructor({connect: {timeout: 60_000}})
