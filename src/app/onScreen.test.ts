import {afterEach, expect, it, vi} from 'vitest'
import {tellIfSeen} from './onScreen'

afterEach(() => vi.unstubAllGlobals())

const start = () => {
  let [frames, visibilityState]: [(() => void)[], string] = [[], 'visible']
  const worker = new EventTarget()
  const request = vi.fn<(...given: unknown[]) => Promise<never>>(() => new Promise(() => {}))
  vi.stubGlobal('navigator', {serviceWorker: worker, locks: {request}})
  vi.stubGlobal('requestAnimationFrame', (frame: () => void) => frames.push(frame))
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState as DocumentVisibilityState)
  tellIfSeen()
  const said: unknown[] = []
  return {
    said, request,
    ask: (data: unknown = {isSeen: true}, ports: unknown[] = [{postMessage: (one: unknown) => said.push(one)}]) => worker.dispatchEvent(Object.assign(new Event('message'), {data, ports})),
    draw: () => { const now = frames; frames = []; now.forEach(frame => frame()) },
    become: (to: string) => { visibilityState = to },
  }
}

it('says that it heard at once, and that it’s on the screen only after a frame was drawn', () => {
  const {ask, said, draw} = start()
  ask()
  expect(said).toEqual(['heard'])
  draw()
  expect(said, 'that one is only about to be drawn').toEqual(['heard'])
  draw()
  draw()
  expect(said).toEqual(['heard', 'drawn'])
})

it('says so later if it draws in the background first', () => {
  const {ask, said, draw, become} = start()
  become('hidden')
  ask()
  for (let i = 0; i < 4; i++) draw()
  expect(said).toEqual(['heard'])
  become('visible')
  draw()
  draw()
  expect(said).toEqual(['heard', 'drawn'])
})

it('lets the service worker know that it can say so, and leaves other messages alone', () => {
  const {ask, said, request} = start()
  expect(request).toHaveBeenCalledWith('achat-tells-if-seen', {mode: 'shared'}, expect.any(Function))
  ask({openRoom: '!a:x'})
  ask(null)
  ask({isSeen: true}, [])
  expect(said).toEqual([])
})
