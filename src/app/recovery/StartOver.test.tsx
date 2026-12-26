import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {Account} from '@/engine/account.testing'
import {StartOver} from './StartOver'

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

const open = async (over: object = {}) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const account = new Account()
  vi.stubGlobal('fetch', account.fetch)
  await account.setUpElsewhere()
  const {me} = account.device()
  Object.assign(me.engine.rpc.encryption, over)
  const page = document.body.appendChild(document.createElement('div'))
  page.addEventListener('click', event => event.preventDefault()) // the link would load its page
  const root = createRoot(page)
  const onKey = vi.fn()
  await act(async () => root.render(<StartOver me={me} onKey={onKey} onBack={() => {}} />))
  const click = (name: RegExp) => act(async () => {
    [...page.querySelectorAll<HTMLElement>('button, a')].find(({textContent}) => name.test(textContent))!.click()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  return {page, onKey, click, leave: () => act(async () => root.unmount())}
}
const APPROVE = {step: 'approve', url: 'https://account.example/'}

it('calls off what is waiting for an approval when the person leaves', async () => {
  const cancelIdentityReset = vi.fn(async () => null)
  const {click, leave, onKey} = await open({cancelIdentityReset, resetIdentity: async () => APPROVE, continueIdentityReset: () => new Promise(() => {})})
  await click(/^Start over/)
  await click(/^Open account\.example/)
  expect(cancelIdentityReset).not.toHaveBeenCalled()
  await leave()
  expect(cancelIdentityReset).toHaveBeenCalledOnce()
  expect(onKey).not.toHaveBeenCalled()
})

it('begins again after it stopped half-way, instead of trying what can’t work any more', async () => {
  const {page, click} = await open({resetIdentity: async () => APPROVE, continueIdentityReset: async () => { throw new Error('no connection') }})
  await click(/^Start over/)
  await click(/^Open account\.example/)
  expect(page.querySelector('[role=alert]')?.textContent).toContain('didn’t finish')
  expect([...page.querySelectorAll('button')].map(({textContent}) => textContent)).toEqual(['Start over', 'Go back'])
})
