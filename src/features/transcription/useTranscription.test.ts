import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {microphone} from '../voice/microphone'
import * as device from './device'
import {openParakeet} from './parakeet'
import {getReadyWhileRecording} from './useTranscription'

const dispose = vi.hoisted(() => vi.fn())
vi.mock('./parakeet', () => ({
  openParakeet: vi.fn(async () => ({prepare: async () => true, transcribe: async () => '', dispose})),
}))

const settle = () => new Promise(resolve => setTimeout(resolve))
const record = () => {
  microphone.onUse?.()
  return settle()
}
let stop: () => void
beforeEach(() => {
  vi.mocked(openParakeet).mockClear()
  dispose.mockClear()
  stop = getReadyWhileRecording({} as ChatApi)
})
afterEach(() => {
  stop()
  device.forget()
  vi.restoreAllMocks()
})

it('loads the model for a recording only while transcribing automatically is on', async () => {
  await record()
  expect(openParakeet).not.toHaveBeenCalled()
  device.setAutomatic(true)
  await record()
  expect(openParakeet).toHaveBeenCalledOnce()
})

it('leaves no model behind when the chat goes, or another takes its place', async () => {
  device.setAutomatic(true)
  await record()
  dispose.mockClear()
  stop()
  expect(dispose).toHaveBeenCalledOnce()
  stop = getReadyWhileRecording({} as ChatApi)
  await record()
  const second = getReadyWhileRecording({} as ChatApi)
  stop()
  stop = second
  await record()
  expect(dispose).toHaveBeenCalledTimes(2)
})

it('doesn’t load it in the background, where a phone would end the app for it', async () => {
  device.setAutomatic(true)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  await record()
  expect(openParakeet).not.toHaveBeenCalled()
})
