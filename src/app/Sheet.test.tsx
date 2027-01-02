import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {HALF_TO_HALF_MS, passTime, pressAt, stopClock} from './settled.testing'
import {Sheet, useOpened} from './Sheet'

it('gives no button the focus because the finger that opened the sheet is lifted over it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  HTMLDialogElement.prototype.showModal ??= () => {}
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<Sheet label="Options" onClose={() => {}}>{() => <button>Delete</button>}</Sheet>))
  const button = page.querySelector('button')!
  const mayFocus = () => button.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true}))
  expect(mayFocus()).toBe(false)
  button.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))
  expect(mayFocus()).toBe(true)
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it('closes for a tap outside of it, but not for the second half of the double tap that opened it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  stopClock()
  await act(async () => root.render(<Sheet label="Options" onClose={() => {}}>{() => <p>…</p>}</Sheet>))
  const sheet = page.querySelector('dialog')!
  const tapOutside = () => act(async () => ['pointerdown', 'click'].forEach(type => void sheet.dispatchEvent(Object.defineProperty(new MouseEvent(type, {bubbles: true, detail: 1, clientX: 50, clientY: 50}), 'timeStamp', {value: performance.now()}))))
  passTime(HALF_TO_HALF_MS)
  await tapOutside()
  expect(sheet.open).toBe(true)
  passTime(1)
  await tapOutside()
  expect(sheet.open).toBe(false)
  passTime(HALF_TO_HALF_MS)
  const under = page.appendChild(document.createElement('button'))
  const pressed = vi.fn()
  under.addEventListener('click', pressed)
  under.dispatchEvent(pressAt('click', performance.now()))
  expect(pressed, 'nor does the second half of the one that closed it hit what lies there').not.toHaveBeenCalled()
  await act(async () => root.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('is open when it’s opened again before the browser has said that the last one closed', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let opened!: ReturnType<typeof useOpened<string>>
  const Menus = () => {
    opened = useOpened<string>()
    return opened.what && <Sheet key={opened.nth} label={opened.what} onClose={opened.close}>{close => <button onClick={close}>Mute</button>}</Sheet>
  }
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<Menus />))
  await act(async () => opened.open('Fay'))
  const first = page.querySelector('dialog')!
  // As a browser does it: at first it's only gone from the screen.
  first.close = () => first.removeAttribute('open')
  await act(async () => page.querySelector('button')!.click())
  expect(first.open).toBe(false)
  const {close} = opened
  await act(async () => opened.open('Fay'))
  await act(async () => {
    first.dispatchEvent(new Event('close'))
    close()
  })
  expect(page.querySelector('dialog')?.open).toBe(true)
  await act(async () => opened.close())
  expect(page.querySelector('dialog')).toBeNull()
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it('stays open when one that was opened in it closes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  const [outer, inner] = [vi.fn(), vi.fn()]
  await act(async () => root.render(<Sheet label="Share" onClose={outer}>{() => <Sheet label="A picture" onClose={inner}>{() => null}</Sheet>}</Sheet>))
  const [first, second] = page.querySelectorAll('dialog')
  await act(async () => second.dispatchEvent(new Event('close')))
  expect([outer.mock.calls.length, inner.mock.calls.length]).toEqual([0, 1])
  await act(async () => first.dispatchEvent(new Event('close')))
  expect(outer).toHaveBeenCalledOnce()
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})
