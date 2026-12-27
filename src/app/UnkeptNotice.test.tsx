import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {hasUnsentHere, mayInterrupt} from './stayOpen'
import {UnkeptNotice} from './UnkeptNotice'

it('says so while text isn’t on the device, and keeps achat from starting itself again', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let areKept = true
  let tell = () => {}
  const chat = {drafts: {texts: {areKept: () => areKept, subscribe: (listener: () => void) => { tell = listener; return () => {} }}}} as unknown as ChatApi
  const page = document.createElement('div')
  const root = createRoot(page)
  const say = (kept: boolean) => act(async () => { areKept = kept; tell() })
  await act(async () => root.render(<UnkeptNotice chat={chat} />))
  expect([page.textContent, mayInterrupt()]).toEqual(['', true])
  await say(false)
  expect(page.textContent).toContain('isn’t kept on this device')
  expect([mayInterrupt(), hasUnsentHere()]).toEqual([false, true])
  await say(true)
  expect([page.textContent, mayInterrupt()]).toEqual(['', true])
  await say(false)
  await act(async () => root.unmount())
  expect(mayInterrupt()).toBe(true)
  vi.unstubAllGlobals()
})
