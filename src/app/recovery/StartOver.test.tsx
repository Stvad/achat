import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {Account} from '@/engine/account.testing'
import {typeInto} from '../typing.testing'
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
  page.addEventListener('click', event => { if ((event.target as Element).closest('a')) event.preventDefault() }) // it would load its page
  const root = createRoot(page)
  const onKey = vi.fn()
  await act(async () => root.render(<StartOver me={me} onKey={onKey} onBack={() => {}} />))
  /** Lets React draw until `check` holds. */
  const until = <T,>(check: () => T) => vi.waitFor(async () => {
    await act(async () => {})
    return check()
  })
  const click = async (name: RegExp) => {
    const control = await until(() => {
      const found = [...page.querySelectorAll<HTMLElement>('button, a')].find(({textContent}) => name.test(textContent))
      if (!found) throw new Error(`There is no ${name}`)
      return found
    })
    await act(async () => control.click())
  }
  return {page, onKey, until, click, leave: () => act(async () => root.unmount())}
}
const APPROVE = {step: 'approve', url: 'https://account.example/'}

it('calls off what is waiting for an approval when the person leaves', async () => {
  const cancelIdentityReset = vi.fn(async () => null)
  const continueIdentityReset = vi.fn(() => new Promise(() => {}))
  const {page, click, until, leave, onKey} = await open({cancelIdentityReset, resetIdentity: async () => APPROVE, continueIdentityReset})
  await click(/^Start over/)
  await click(/^Open account\.example/)
  await until(() => expect(continueIdentityReset).toHaveBeenCalled())
  const {href, target} = page.querySelector('a')!
  expect([href, target], 'beside achat, which waits here').toEqual([APPROVE.url, '_blank'])
  expect(cancelIdentityReset).not.toHaveBeenCalled()
  await leave()
  expect(cancelIdentityReset).toHaveBeenCalledOnce()
  expect(onKey).not.toHaveBeenCalled()
})

it('begins again after it stopped half-way, instead of trying what can’t work any more', async () => {
  const {page, until, click} = await open({resetIdentity: async () => APPROVE, continueIdentityReset: async () => { throw new Error('no connection') }})
  await click(/^Start over/)
  await click(/^Open account\.example/)
  await until(() => expect(page.querySelector('[role=alert]')?.textContent).toContain('didn’t finish'))
  expect([...page.querySelectorAll('button')].map(({textContent}) => textContent)).toEqual(['Start over', 'Go back'])
})

it('asks again after a wrong password, and gives the new key after the right one', async () => {
  const {page, until, click, onKey} = await open()
  const type = (text: string) => act(async () => typeInto(page.querySelector('input')!, text))
  await click(/^Start over/)
  await until(() => expect(page.querySelector('input')).not.toBeNull())
  await type('wrong')
  await click(/^Delete the old keys/)
  await until(() => expect(page.querySelector('[role=alert]')?.textContent).toContain('That password isn’t right'))
  expect(onKey).not.toHaveBeenCalled()
  await type('right')
  await click(/^Delete the old keys/)
  await until(() => expect(onKey).toHaveBeenCalledOnce())
})
