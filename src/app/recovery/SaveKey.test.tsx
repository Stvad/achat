import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {Account} from '@/engine/account.testing'
import {createRecoveryKey} from '@/engine/recovery'
import {typeInto} from '../typing.testing'
import {watchForKeys} from './keptFrom.testing'
import {SaveKey, showsKey} from './SaveKey'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
  sessionStorage.clear()
})

it('takes the end of the key, or all of it, however it was copied or typed', () => {
  const key = 'EsTC Pxwh K562 kz2X esyG SCws Hv3d ADtT 8XpN Fd2m P1LZ Vtaa'
  expect(['Vtaa', ' vta a', key, key.replaceAll(' ', ''), `${key}\n`].map(typed => showsKey(typed, key))).toEqual([true, true, true, true, true])
  expect(['', ' ', 'taa', 'EsTC', 'P1LZ', 'P1LZ Vtaa'].map(typed => showsKey(typed, key))).toEqual([false, false, false, false, false, false])
})

const shown = async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const account = new Account()
  vi.stubGlobal('fetch', account.fetch)
  const {me} = account.device()
  const key = await createRecoveryKey(me)
  const onSaved = vi.fn()
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<SaveKey me={me} recoveryKey={key} onSaved={onSaved} />))
  const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())
  const type = (text: string) => act(async () => typeInto(page.querySelector('input')!, text))
  const says = (text: string) => vi.waitFor(async () => {
    await act(async () => {})
    expect(page.textContent).toContain(text)
  })
  return {account, key, page, onSaved, press, type, says, leave: () => act(async () => root.unmount())}
}

it('gives the key away only when told to: to the clipboard, a password manager or a file', async () => {
  const kept = {copied: [] as string[], managed: [] as object[], saved: [] as Blob[]}
  vi.stubGlobal('PasswordCredential', class { constructor(public data: object) {} })
  vi.stubGlobal('navigator', Object.create(navigator, {
    clipboard: {value: {writeText: async (text: string) => { kept.copied.push(text) }}},
    credentials: {value: {store: async ({data}: {data: object}) => { kept.managed.push(data) }}},
  }))
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
    kept.saved.push(blob as Blob)
    return 'about:blank'
  })
  const {key, press, says, leave} = await shown()
  expect(kept).toEqual({copied: [], managed: [], saved: []})
  await press('Copy')
  await says('Copied.')
  await press('Password manager')
  await press('Save as a file')
  await says('in your downloads')
  expect([kept.copied, kept.managed]).toEqual([[key], [{id: 'Recovery key for @me:x', password: key}]])
  const file = await kept.saved[0].text()
  expect([file.includes(key), file.includes('@me:x')]).toEqual([true, true])
  await leave()
})

it('counts as saved only once they have shown its end, can be looked at again, and leaves the key nowhere', async () => {
  const placesWith = watchForKeys()
  const {key, page, onSaved, press, type, says, leave} = await shown()
  await press('I saved it')
  await type('0000')
  await press('Done')
  await says('That isn’t how your key ends')
  expect(onSaved).not.toHaveBeenCalled()
  expect(page.textContent, 'or they could type it from there').not.toContain(key.slice(-4))
  await press('Show the key again')
  expect(page.querySelector('.recovery-key')!.textContent.trim()).toBe(key.replace(/\s+/g, ' '))
  await press('I saved it')
  await type(key.slice(-4))
  await press('Done')
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
  await leave()
  expect(placesWith(key)).toEqual([])
})

it('doesn’t count as saved when another device has taken over the account meanwhile', async () => {
  const {account, key, page, onSaved, press, type, says, leave} = await shown()
  await account.setUpElsewhere()
  await press('I saved it')
  await type(key.slice(-4))
  await press('Done')
  await says('This key doesn’t open everything in your account')
  expect(page.querySelector('[role=alert]')).not.toBeNull()
  expect(onSaved).not.toHaveBeenCalled()
  await leave()
})
