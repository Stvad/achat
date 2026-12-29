import {readFileSync} from 'node:fs'
import type {InputVideoTrack} from 'mediabunny'
import {expect, it} from 'vitest'
import {checkWhole, open} from './convert'

// Only what needs no encoder. The rest is in scripts/browser/video-size.scenario.mjs.

/** Two seconds, with sound. */
const walk = readFileSync('scripts/browser/walk.mov')
const check = (made: Uint8Array<ArrayBuffer>, original: Uint8Array<ArrayBuffer>) => open(new Blob([original]), opened => checkWhole(new Blob([made]), opened))
/** The same without its last track, which is the sound. */
const silent = () => {
  const bytes = new Uint8Array(walk)
  bytes.set(new TextEncoder().encode('free'), walk.lastIndexOf('trak'))
  return bytes
}

it('refuses a video that isn’t whole any more', async () => {
  await check(new Uint8Array(walk), new Uint8Array(walk))
  await check(silent(), silent())
  await expect(check(silent(), new Uint8Array(walk))).rejects.toThrow('The sound is not there')
  const longer = {video: {computeDuration: async () => 2.6} as InputVideoTrack, sound: null}
  await expect(checkWhole(new Blob([silent()]), longer)).rejects.toThrow('The video is 2 instead of 2.6 seconds long.')
})
