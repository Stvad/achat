import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {Sheet} from './Sheet'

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
