// @vitest-environment node
import {createServer} from 'node:net'
import {expect, it} from 'vitest'
import {freePort} from './homeserver.mjs'

it('gives ports that nothing else takes before a slow server has started', async () => {
  const first = await freePort()
  const taken = createServer()
  await new Promise(resolve => taken.listen(first + 1, '127.0.0.1', resolve))
  try {
    const more = await Promise.all([freePort(), freePort(), freePort()])
    expect(new Set([first, first + 1, ...more]).size).toBe(5)
    // Linux gives outgoing connections those from 32768 on, macOS those from 49152.
    expect(Math.max(...more)).toBeLessThan(32_768)
  } finally {
    taken.close()
  }
})
