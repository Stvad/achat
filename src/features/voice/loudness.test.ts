import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createMeter, orMeasured} from './loudness'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))

const stream = {getAudioTracks: () => ['the track']} as never
const recorded = new ArrayBuffer(8)
const decoding = (decode: (bytes: ArrayBuffer) => Promise<unknown>) => {
  const decodeAudioData = vi.fn(decode)
  vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decodeAudioData })
  return decodeAudioData
}

it('measures the track itself where the browser allows it, all since the last time', async () => {
  let give: (value: number) => void = () => {}
  const [close, cancel] = [vi.fn(), vi.fn()]
  vi.stubGlobal('MediaStreamTrackProcessor', class {
    readable = new ReadableStream({
      start: controller => { give = value => controller.enqueue({numberOfFrames: 4, copyTo: (into: Float32Array, how: unknown) => {
        expect(how).toEqual({planeIndex: 0, format: 'f32-planar'})
        into.fill(value)
      }, close}) },
      cancel,
    })
  })
  const meter = createMeter(stream)
  expect(meter.level()).toBe(0)
  give(.1)
  give(.1)
  await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(2))
  expect(meter.level()).toBeCloseTo(.4)
  expect([meter.level(), meter.level()].map(level => +level.toFixed(2)), 'the page may just be busy').toEqual([.4, .4])
  expect([meter.level(), meter.level()], 'nothing comes any more').toEqual([0, 0])
  give(-1)
  await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(3))
  expect(meter.level()).toBe(1)
  meter.stop()
  await vi.waitFor(() => expect(cancel).toHaveBeenCalled())
})

it('goes on asking an AudioContext to run until it does', () => {
  const resume = vi.fn(async () => {})
  const context = {state: 'suspended', resume, close: async () => {}, createAnalyser: () => ({fftSize: 4, getFloatTimeDomainData: (into: Float32Array) => into.fill(.1)}), createMediaStreamSource: () => ({connect() {}})}
  vi.stubGlobal('AudioContext', function () { return context })
  const meter = createMeter(stream)
  expect(meter.level()).toBeCloseTo(.4)
  expect(resume).toHaveBeenCalledTimes(2)
  context.state = 'running'
  meter.level()
  expect(resume).toHaveBeenCalledTimes(2)
})

it('takes the next way to measure if one doesn’t work, and never stops a recording', () => {
  const broken = class { constructor() { throw new Error('no') } }
  vi.stubGlobal('MediaStreamTrackProcessor', broken)
  const close = vi.fn()
  vi.stubGlobal('AudioContext', function () {
    return {state: 'running', resume: async () => {}, close, createAnalyser: () => ({fftSize: 4, getFloatTimeDomainData: (into: Float32Array) => into.fill(.1)}), createMediaStreamSource: () => ({connect() {}})}
  })
  const meter = createMeter(stream)
  expect(meter.level()).toBeCloseTo(.4)
  meter.stop()
  expect(close).toHaveBeenCalled()
  vi.stubGlobal('AudioContext', broken)
  expect(createMeter(stream).level()).toBe(0)
})

it('measures the recorded sound only if nothing was heard, and leaves the recording whole', async () => {
  const decode = decoding(async bytes => {
    structuredClone(bytes, {transfer: [bytes]}) // as browsers do
    return {getChannelData: () => Float32Array.from([0, 0, .1, .1])}
  })
  const heard = [0, .2]
  expect(await orMeasured(heard, recorded)).toBe(heard)
  expect(decode).not.toHaveBeenCalled()
  expect((await orMeasured([0, 0], recorded)).map(level => +level.toFixed(2))).toEqual([0, .4])
  expect(recorded.byteLength).toBe(8)
  decoding(async () => ({getChannelData: () => Float32Array.from([2e-34, 2e-34])})) // Chrome's, of silence
  expect(await orMeasured([0, 0], recorded)).toEqual([0, 0])
})

it('keeps the flat wave if the sound can’t be measured, takes too long, or is very long', async () => {
  const flat = [0, 0]
  decoding(() => Promise.reject(new Error('no')))
  expect(await orMeasured(flat, recorded)).toBe(flat)
  vi.useFakeTimers()
  decoding(() => new Promise(() => {}))
  const waiting = orMeasured(flat, recorded)
  await vi.advanceTimersByTimeAsync(3000)
  expect(await waiting).toBe(flat)
  const decode = decoding(async () => null)
  expect(await orMeasured(flat, new ArrayBuffer(1_200_001))).toBe(flat)
  expect(decode).not.toHaveBeenCalled()
})
